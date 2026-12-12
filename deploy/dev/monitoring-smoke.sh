#!/usr/bin/env bash
set -euo pipefail

certificate=${1:?Pass the trusted certificate}
origin=${2:?Pass the HTTPS origin}
credentials=${3:?Pass a chmod-600 curl config with Grafana credentials}
probe=${4:-"KAN50-$(date +%s)-$$"}
http() {
  curl --silent --show-error --max-time 10 --cacert "$certificate" "$@"
}
test "$(http -o /dev/null -w '%{http_code}' "$origin/grafana/api/user")" = 401
http --fail --config "$credentials" "$origin/grafana/api/user" | \
  node -e 'let s="";for await(const c of process.stdin)s+=c;if(!JSON.parse(s).isGrafanaAdmin)process.exit(1)'
echo 'PASS: Grafana is available over HTTPS and requires authentication'
# A unique failed request produces a real Docker log through Nginx, without injecting a fake Loki entry.
if [[ ${5:-} != search-only ]]; then
  test "$(http -o /dev/null -w '%{http_code}' "$origin/$probe")" = 404
fi
query="{service=\"nginx\",environment=\"dev\"} |= \"$probe\""
for attempt in {1..45}; do
  if http --fail --config "$credentials" --get \
    --data-urlencode "query=$query" --data-urlencode 'limit=10' \
    "$origin/grafana/api/datasources/proxy/uid/loki/loki/api/v1/query_range" | \
    node -e 'let s="";for await(const c of process.stdin)s+=c;const j=JSON.parse(s);if(j.status!=="success"||!j.data.result.some(r=>r.values.length))process.exit(1)'; then
    echo 'PASS: Nginx Docker log reaches Alloy, Loki and authenticated Grafana search'
    exit 0
  fi
  sleep 2
done
echo 'Log probe did not reach Loki within 90 seconds.' >&2
exit 1
