#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."
scratch=$(mktemp -d "${TMPDIR:-/tmp}/kan47.XXXXXX")
project="kan47-test-$(date +%s)-$$"
password=$(openssl rand -hex 24)
http_port=${KAN47_TEST_HTTP_PORT:-18080}
https_port=${KAN47_TEST_HTTPS_PORT:-18443}

stack() {
  docker compose --project-name "$project" --env-file "$scratch/stack.env" \
    -f deploy/dev/compose.yml -f "$scratch/smoke.yml" "$@"
}

cleanup() {
  result=$?
  trap - EXIT
  if ! stack down --volumes --remove-orphans; then
    echo 'Could not remove the temporary test stack.' >&2
    result=1
  fi
  rm -rf "$scratch"
  exit "$result"
}

mkdir "$scratch/textfile" "$scratch/tls" "$scratch/acme"
# Without the Docker socket cAdvisor sees its own cgroup but no Compose labels.
# Supply only those labels and exercise the shared stack's actual relabeling rules.
shared_project=$(awk '/^name:/ {print $2}' deploy/dev/compose.yml)
awk -v project="$shared_project" '
  { print }
  /targets: \[cadvisor:8080\]/ {
    print "        labels:"
    print "          container_label_com_docker_compose_project: " project
    print "          container_label_com_docker_compose_service: smoke-cadvisor"
  }
' deploy/dev/monitoring/prometheus.yml > "$scratch/prometheus.yml"
chmod 644 "$scratch/prometheus.yml"
cat > "$scratch/smoke.yml" <<EOF
services:
  prometheus:
    volumes:
      - $scratch/prometheus.yml:/etc/prometheus/prometheus.yml:ro
EOF
openssl req -x509 -newkey rsa:2048 -nodes -days 1 \
  -keyout "$scratch/tls/privkey.pem" -out "$scratch/tls/fullchain.pem" \
  -subj /CN=localhost -addext subjectAltName=DNS:localhost >/dev/null 2>&1
cat > "$scratch/stack.env" <<EOF
API_IMAGE=${KAN47_TEST_IMAGE:-messenger-api:kan47}
API_DOMAIN=localhost
API_ENV_FILE=$scratch/api.env
CORS_ORIGIN=http://localhost:3000
POSTGRES_DB=messenger
POSTGRES_USER=messenger
POSTGRES_PASSWORD=$password
TLS_CERTS_DIR=$scratch/tls
HTTP_BIND=127.0.0.1
HTTP_PORT=$http_port
HTTPS_PORT=$https_port
ACME_WEBROOT=$scratch/acme
MAIL_AUTH_FILE=$scratch/mail.htpasswd
GRAFANA_ADMIN_PASSWORD_FILE=$scratch/grafana-admin-password
GRAFANA_PUBLIC_PORT=:$https_port
COMPOSE_PROJECT_NAME=$project
METRICS_HOST_FILE=./monitoring/test-host.yml
METRICS_TEXTFILE_DIR=$scratch/textfile
METRICS_PASSWORD_FILE=$scratch/metrics-password
EOF
chmod 600 "$scratch/stack.env"
printf '%s\n' 'GITHUB_WEBHOOK_SECRET=smoke-webhook-secret' > "$scratch/api.env"
chmod 600 "$scratch/api.env"
mail_hash=$(printf '%s' "$password" | openssl passwd -apr1 -stdin)
printf 'dev:%s\n' "$mail_hash" > "$scratch/mail.htpasswd"
printf 'user = "dev:%s"\n' "$password" > "$scratch/mail-curl.conf"
chmod 600 "$scratch/mail-curl.conf"
printf '%s\n' "$password" > "$scratch/grafana-admin-password"
chmod 644 "$scratch/grafana-admin-password"
printf 'user = "admin:%s"\n' "$password" > "$scratch/grafana-curl.conf"
chmod 600 "$scratch/grafana-curl.conf"
openssl rand -hex 32 > "$scratch/metrics-password"
chmod 644 "$scratch/metrics-password"
trap cleanup EXIT

stack config --quiet
printf acme-ok > "$scratch/acme/probe"
mkdir -p "$scratch/acme/.well-known/acme-challenge"
mv "$scratch/acme/probe" "$scratch/acme/.well-known/acme-challenge/probe"
stack up -d --wait --wait-timeout 180 postgres redis
bash deploy/dev/monitoring/prepare-postgres.sh "$(stack ps -q postgres)" "$scratch/metrics-password"
stack run --rm migrate
stack run --rm migrate
stack up -d --wait --wait-timeout 180
stack exec -T nginx nginx -t
printf 'headers\nheaders\n  test0: 123 0 0 0 0 0 0 0 456 0 0 0 0 0 0 0\n' > "$scratch/net-dev"
bash deploy/dev/monitoring/collect-host.sh "$project" "$scratch/textfile" "$scratch/net-dev"
grep -Fq 'messenger_container_state{service="api",state="running",health="healthy"} 1' "$scratch/textfile/docker.prom"
grep -Fq 'node_network_transmit_bytes_total{device="test0"} 456' "$scratch/textfile/docker.prom"
stack exec -T api node --input-type=module - < deploy/dev/verify-api.mjs

health() {
  curl --fail --silent --show-error --cacert "$scratch/tls/fullchain.pem" \
    "https://localhost:$https_port/api/health"
}
test "$(health)" = '{"status":"ok"}'
for path in workspaces workspaces/smoke; do
  test "$(curl --silent --show-error --cacert "$scratch/tls/fullchain.pem" -o /dev/null -w '%{http_code}' \
    "https://localhost:$https_port/api/$path")" = 401
done
headers=$(curl --fail --silent --show-error --cacert "$scratch/tls/fullchain.pem" \
  -H 'Origin: http://localhost:3000' -H 'X-Request-ID: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' -D - -o /dev/null \
  "https://localhost:$https_port/api/health")
request_id=$(printf '%s\n' "$headers" | awk 'tolower($1) == "x-request-id:" {print $2}' | tr -d '\r')
[[ "$request_id" =~ ^[0-9a-f]{32}$ && "$request_id" != aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ]]
[[ "$(stack logs nginx)" == *"$request_id GET /api/health 200"* ]]
[[ "$(stack logs api)" == *"\"requestId\":\"$request_id\""* ]]
test "$(curl --silent --show-error --cacert "$scratch/tls/fullchain.pem" -o /dev/null -w '%{http_code}' \
  "https://localhost:$https_port/metrics")" = 404
echo 'PASS: Nginx and API share a generated request ID, metrics are internal'
# HTTP header names are case-insensitive; require the exact allowed origin.
printf '%s\n' "$headers" | grep -Eiq '^access-control-allow-origin: http://localhost:3000[[:space:]]*$'
headers=$(curl --silent --show-error -D - -o /dev/null "http://localhost:$http_port/api/health")
[[ "$headers" == *'308 Permanent Redirect'* ]]
[[ "$headers" == *'Location: https://localhost/api/health'* ]]
test "$(curl --fail --silent http://localhost:$http_port/.well-known/acme-challenge/probe)" = acme-ok
echo 'PASS: HTTPS with certificate verification, API health, CORS, HTTP redirect and ACME webroot'
# The GitHub webhook route accepts up to 2 MB through Nginx instead of the default 1 MB.
node -e '
  const { createHmac } = require("node:crypto");
  const { writeFileSync } = require("node:fs");
  const body = JSON.stringify({ zen: "x".repeat(1_300_000) });
  const signature = createHmac("sha256", "smoke-webhook-secret").update(body).digest("hex");
  writeFileSync(process.argv[1], body);
  writeFileSync(process.argv[2], `sha256=${signature}`);
  writeFileSync(process.argv[3], JSON.stringify({ zen: "x".repeat(2_200_000) }));
' "$scratch/webhook-ok.json" "$scratch/webhook-ok.sig" "$scratch/webhook-large.json"
test "$(curl --silent --show-error --max-time 10 --cacert "$scratch/tls/fullchain.pem" \
  -o /dev/null -w '%{http_code}' \
  -H 'Content-Type: application/json' \
  -H 'X-GitHub-Event: ping' \
  -H 'X-GitHub-Delivery: smoke-webhook-1' \
  -H "X-Hub-Signature-256: $(cat "$scratch/webhook-ok.sig")" \
  --data-binary @"$scratch/webhook-ok.json" \
  "https://localhost:$https_port/api/github/webhooks")" = 200
test "$(curl --silent --show-error --max-time 10 --cacert "$scratch/tls/fullchain.pem" \
  -o /dev/null -w '%{http_code}' \
  -H 'Content-Type: application/json' \
  --data-binary @"$scratch/webhook-large.json" \
  "https://localhost:$https_port/api/github/webhooks")" = 413
echo 'PASS: GitHub webhook accepts a 1.3 MB body through Nginx and rejects a body over 2 MB'
test "$(curl --silent --cacert "$scratch/tls/fullchain.pem" -o /dev/null -w '%{http_code}' "https://localhost:$https_port/mail/")" = 401
curl --fail --silent --config "$scratch/mail-curl.conf" --cacert "$scratch/tls/fullchain.pem" \
  "https://localhost:$https_port/mail/api/v1/info" > /dev/null
echo 'PASS: shared Mailpit over HTTPS requires authentication'
monitor_probe="KAN50-$(date +%s)-$$"
bash deploy/dev/monitoring-smoke.sh "$scratch/tls/fullchain.pem" \
  "https://localhost:$https_port" "$scratch/grafana-curl.conf" "$monitor_probe"

# Verify actual data via the provisioned datasource, including restricted PostgreSQL access.
metrics() {
  curl --fail --silent --show-error --config "$scratch/grafana-curl.conf" --cacert "$scratch/tls/fullchain.pem" \
    --get --data-urlencode "query=$1" --data-urlencode "time=$2" \
    "https://localhost:$https_port/grafana/api/datasources/proxy/uid/prometheus/api/v1/query" |
    node -e 'let raw=""; for await(const chunk of process.stdin) raw+=chunk;
      const response=JSON.parse(raw);
      if(response.status!=="success" || response.data.result[0]?.value[1]!=="1") process.exit(1)'
}
query='(count(up == 1) == 6) / 6
  and on() http_requests_total{job="api",route="/api/health",status_class="2xx"}
  and on() websocket_connections_active{job="api"} and on() (pg_up == 1) and on() (redis_up == 1)
  and on() pg_stat_statements_seconds_total and on() pg_locks_count and on() redis_memory_used_bytes
  and on() messenger_container_restarts_total{service="api"} and on() node_cpu_seconds_total
  and on() container_memory_working_set_bytes{job="cadvisor",service="smoke-cadvisor"}
  and on() container_cpu_usage_seconds_total{job="cadvisor",service="smoke-cadvisor"}
  and on() (node_network_receive_bytes_total{device="test0"} == 123)
  unless on() pg_stat_statements_query_id{query!=""}'
for attempt in {1..35}; do
  snapshot=$(date +%s)
  if metrics "$query" "$snapshot"; then break; fi
  sleep 2
done
metrics "$query" "$snapshot"
echo 'PASS: Grafana queries Prometheus, all exporters, host snapshot and SQL statistics without query text'

grafana() {
  curl --fail --silent --show-error --config "$scratch/grafana-curl.conf" --cacert "$scratch/tls/fullchain.pem" \
    "https://localhost:$https_port/grafana/api/$1" "${@:2}"
}
grafana dashboards/db -H 'Content-Type: application/json' \
  -d '{"dashboard":{"uid":"manual-probe","title":"Manual probe","panels":[]}}' >/dev/null
node deploy/dev/dashboard-smoke.mts "$scratch" "$https_port" "$request_id" | stack exec -T prometheus promtool test rules /dev/stdin
echo 'PASS: dashboard queries, request correlation, panel links, local-only alert thresholds and low traffic'

for dependency in postgres redis; do
  stack stop "$dependency"
  test "$(curl --silent --show-error --max-time 5 --cacert "$scratch/tls/fullchain.pem" \
    -o /dev/null -w '%{http_code}' "https://localhost:$https_port/api/ready")" = 503
  test "$(health)" = '{"status":"ok"}'
  stack up -d --wait --wait-timeout 60 "$dependency"
  test "$(curl --fail --silent --show-error --max-time 5 --cacert "$scratch/tls/fullchain.pem" \
    "https://localhost:$https_port/api/ready")" = '{"status":"ok"}'
done
echo 'PASS: readiness detects PostgreSQL/Redis outages and recovery while liveness stays up'

for service in postgres redis api mailpit grafana loki alloy prometheus node-exporter cadvisor postgres-exporter redis-exporter; do
  bindings=$(docker inspect --format '{{json .HostConfig.PortBindings}}' "$(stack ps -q "$service")")
  [[ "$bindings" == '{}' || "$bindings" == 'null' ]]
done
stack exec -T api node --input-type=module -e '
  import assert from "node:assert/strict";
  import fs from "node:fs";
  import { createRequire } from "node:module";
  const require = createRequire(import.meta.url);
  const shared = require("@app/shared");
  assert.equal(shared.SocketConnectErrorSchema.safeParse("unauthorized").success, true);
  assert.notEqual(process.getuid(), 0);
  assert.equal(fs.existsSync("src"), false);
  assert.equal(fs.existsSync(".env"), false);
  for (const pkg of ["typescript", "@nestjs/cli", "vitest"]) {
    assert.throws(() => require.resolve(pkg), { code: "MODULE_NOT_FOUND" });
  }
'
echo 'PASS: internal ports unpublished, non-root runtime, compiled shared, no API sources/dev tools/env'
for service in postgres redis api nginx mailpit grafana loki alloy prometheus node-exporter cadvisor postgres-exporter redis-exporter; do
  logging=$(docker inspect --format '{{.HostConfig.LogConfig.Type}} {{index .HostConfig.LogConfig.Config "max-size"}} {{index .HostConfig.LogConfig.Config "max-file"}}' "$(stack ps -q "$service")")
  test "$logging" = 'local 10m 3'
done
echo 'PASS: bounded Docker logs for every service (10 MB x 3)'

# A transport fixture checks polling independently: the real API uses WebSocket only.
stack exec -d api node --input-type=module -e '
  import http from "node:http";
  import { createHash } from "node:crypto";
  const server = http.createServer((req, res) => {
    if (req.url !== "/socket.io/?EIO=4&transport=polling") {
      res.writeHead(400).end(); return;
    }
    res.end("polling-ok");
  });
  server.on("upgrade", (req, socket) => {
    const accept = createHash("sha1")
      .update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
      .digest("base64");
    socket.end("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
  });
  server.listen(3002, "0.0.0.0");
'
stack exec -T nginx sh -c "sed -i 's/api:3001/api:3002/' /etc/nginx/conf.d/default.conf && nginx -s reload"
for attempt in {1..15}; do
  polling=$(curl --silent --show-error --cacert "$scratch/tls/fullchain.pem" \
    "https://localhost:$https_port/socket.io/?EIO=4&transport=polling")
  [[ "$polling" == polling-ok ]] && break
  sleep 1
done
test "$polling" = polling-ok
docker run --rm --network "${project}_edge" \
  -v "$scratch/tls/fullchain.pem:/tmp/ca.pem:ro" \
  "${KAN47_TEST_IMAGE:-messenger-api:kan47}" node --input-type=module -e '
    import tls from "node:tls";
    import fs from "node:fs";
    import assert from "node:assert/strict";
    const socket = tls.connect({
      host: "nginx", port: 443, servername: "localhost",
      ca: fs.readFileSync("/tmp/ca.pem"),
    });
    const timeout = setTimeout(() => { socket.destroy(); process.exit(1); }, 5000);
    socket.on("error", (err) => { console.error(err); process.exit(1); });
    socket.on("secureConnect", () => socket.write(
      "GET /socket.io/?EIO=4&transport=websocket HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n"
    ));
    let headers = "";
    socket.on("data", data => {
      headers += data;
      if (!headers.includes("\r\n\r\n")) return;
      assert.match(headers, /^HTTP\/1.1 101 Switching Protocols/);
      assert.match(headers, /sec-websocket-accept: s3pPLMBiTxaQ9kYGzzhZRbK\+xOo=/i);
      clearTimeout(timeout);
      socket.destroy();
    });
  '
stack up -d --no-deps --force-recreate --wait --wait-timeout 60 nginx
test "$(health)" = '{"status":"ok"}'
echo 'PASS: Nginx recreation renders the mounted template again, replacing the transport fixture'
echo 'PASS: polling path/query preserved and WebSocket upgrade forwarded (transport fixture)'

stack exec -T postgres psql -U messenger -d messenger -v ON_ERROR_STOP=1 \
  -c 'CREATE TABLE kan47_probe (value text); INSERT INTO kan47_probe VALUES ('"'persisted'"');' >/dev/null
stack exec -T redis redis-cli SET kan47:probe persisted >/dev/null
# Redis AOF uses appendfsync everysec; wait for its disk sync before recreation.
sleep 2
nginx_id=$(stack ps -q nginx)
stack up -d --no-deps --force-recreate --wait --wait-timeout 120 api
test "$(stack ps -q nginx)" = "$nginx_id"
for attempt in {1..15}; do
  if response=$(health 2>/dev/null) && [[ "$response" == '{"status":"ok"}' ]]; then
    break
  fi
  sleep 1
done
test "$response" = '{"status":"ok"}'
echo 'PASS: Nginx reaches the recreated API without restarting Nginx'

mail_count=$(curl --fail --silent --config "$scratch/mail-curl.conf" --cacert "$scratch/tls/fullchain.pem" \
  "https://localhost:$https_port/mail/api/v1/messages" | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).total')
test "$mail_count" -gt 0
stack down
stack up -d --wait --wait-timeout 180
test "$(stack exec -T postgres psql -U messenger -d messenger -Atc 'SELECT value FROM kan47_probe')" = persisted
test "$(stack exec -T redis redis-cli GET kan47:probe)" = persisted
test "$(health)" = '{"status":"ok"}'
bash deploy/dev/monitoring-smoke.sh "$scratch/tls/fullchain.pem" \
  "https://localhost:$https_port" "$scratch/grafana-curl.conf" "$monitor_probe" search-only
metrics "$query" "$snapshot"
grafana dashboards/uid/manual-probe | node -e '
  const result = JSON.parse(require("fs").readFileSync(0, "utf8"));
  if (result.meta.provisioned || result.dashboard.title !== "Manual probe") process.exit(1)'
grafana 'search?tag=messenger-dev' | node -e '
  if (JSON.parse(require("fs").readFileSync(0, "utf8")).length !== 5) process.exit(1)'
echo 'PASS: manual dashboard and five provisioned dashboards survive restart'
echo 'PASS: Prometheus retains the pre-restart snapshot'
echo 'PASS: Grafana credentials and collected Loki logs survive down/up'
test "$(curl --fail --silent --config "$scratch/mail-curl.conf" --cacert "$scratch/tls/fullchain.pem" \
  "https://localhost:$https_port/mail/api/v1/messages" | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).total')" = "$mail_count"
logs=$(stack logs --no-color)
[[ "$logs" != *"$password"* ]]
[[ "$logs" != *"$(cat "$scratch/metrics-password")"* ]]
echo 'PASS: PostgreSQL/Redis/Mailpit data survives down/up; generated password absent from service logs'

# Invitation URLs contain a secret in the path. Exercise both access and upstream error logging.
log_token=$(openssl rand -hex 24)
test "$(curl --silent --show-error --max-time 10 -o /dev/null -w '%{http_code}' \
  "http://localhost:$http_port/api/invitations/by-token/$log_token?probe=$log_token")" = 308
for path in api/invitations/by-token API/Invitations/By-Token; do
  test "$(curl --silent --show-error --max-time 10 --cacert "$scratch/tls/fullchain.pem" \
    -o /dev/null -w '%{http_code}' "https://localhost:$https_port/$path/$log_token?probe=$log_token")" = 404
done
logs=$(stack logs --no-color)
if [[ "$logs" == *"$log_token"* ]]; then
  echo 'Invitation token leaked into access logs.' >&2
  printf '%s\n' "$logs" | grep -F "$log_token" | sed "s/$log_token/[redacted-probe]/g" >&2
  exit 1
fi
# The GitHub OAuth callbacks carry the one-time code and state in the query.
oauth_code=$(openssl rand -hex 24)
oauth_state=$(openssl rand -hex 24)
for callback in api/auth/github/callback api/auth/github/link/callback; do
  test "$(curl --silent --show-error --max-time 10 -o /dev/null -w '%{http_code}' \
    "http://localhost:$http_port/$callback?code=$oauth_code&state=$oauth_state")" = 308
done
test "$(curl --silent --show-error --max-time 10 --cacert "$scratch/tls/fullchain.pem" \
  -o /dev/null -w '%{http_code}' \
  "https://localhost:$https_port/api/auth/github/callback?code=$oauth_code&state=$oauth_state")" = 302
test "$(curl --silent --show-error --max-time 10 --cacert "$scratch/tls/fullchain.pem" \
  -o /dev/null -w '%{http_code}' \
  "https://localhost:$https_port/api/auth/github/link/callback?code=$oauth_code&state=$oauth_state")" = 401
# A closed port on the running API produces a deterministic connection-refused error.
stack exec -T nginx sh -c "sed -i 's/api:3001/api:3999/' /etc/nginx/conf.d/default.conf && nginx -s reload"
for attempt in {1..15}; do
  status=$(curl --silent --show-error --max-time 5 --cacert "$scratch/tls/fullchain.pem" \
    -o /dev/null -w '%{http_code}' "https://localhost:$https_port/API/Invitations/By-Token/$log_token?probe=$log_token")
  [[ "$status" == 502 ]] && break
  sleep 1
done
test "$status" = 502
for callback in api/auth/github/callback api/auth/github/link/callback; do
  test "$(curl --silent --show-error --max-time 10 --cacert "$scratch/tls/fullchain.pem" \
    -o /dev/null -w '%{http_code}' \
    "https://localhost:$https_port/$callback?code=$oauth_code&state=$oauth_state")" = 502
done
stack exec -T nginx sh -c "sed -i 's/api:3999/api:3001/' /etc/nginx/conf.d/default.conf && nginx -s reload"
logs=$(stack logs --no-color)
if [[ "$logs" == *"$log_token"* ]]; then
  echo 'Invitation token leaked into service logs.' >&2
  printf '%s\n' "$logs" | grep -F "$log_token" | sed "s/$log_token/[redacted-probe]/g" >&2
  exit 1
fi
for secret in "$oauth_code" "$oauth_state"; do
  if [[ "$logs" == *"$secret"* ]]; then
    echo 'OAuth code or state leaked into service logs.' >&2
    printf '%s\n' "$logs" | grep -F "$secret" | sed "s/$secret/[redacted-probe]/g" >&2
    exit 1
  fi
done
[[ "$logs" == *'/api/invitations/by-token/[redacted] 404'* ]]
[[ "$logs" == *'/api/invitations/by-token/[redacted] 502'* ]]
[[ "$logs" == *'/api/auth/github/callback 302'* ]]
[[ "$logs" == *'/api/auth/github/callback 502'* ]]
[[ "$logs" == *'/api/auth/github/link/callback 401'* ]]
[[ "$logs" == *'/api/auth/github/link/callback 502'* ]]
echo 'PASS: invitation tokens and OAuth code/state stay out of logs for redirects, 404 and upstream 502 responses'
stack ps -a
echo 'KAN-47/48/50/56 smoke test passed'
