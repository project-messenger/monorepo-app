#!/usr/bin/env bash
# Run once against the running PostgreSQL container, including existing volumes.
set -euo pipefail
container=${1:?Pass the PostgreSQL container ID}
secret=${2:-/etc/messenger-dev/metrics-password}
if [[ ! -e "$secret" ]]; then
  umask 077
  openssl rand -hex 32 > "$secret"
  chown 65534:65534 "$secret"
  chmod 400 "$secret"
fi
test -s "$secret"
# psql reads both password prompts from stdin without a TTY. Only the verifier reaches SQL.
{ cat "$secret"; cat "$secret"; } | docker exec -i "$container" sh -ec '
  exec psql -X -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 \
    -c "CREATE EXTENSION IF NOT EXISTS pg_stat_statements" \
    -c "DO \$\$ BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = \$role\$messenger_metrics\$role\$) THEN
        CREATE ROLE messenger_metrics LOGIN;
      END IF;
    END \$\$" \
    -c "GRANT pg_monitor TO messenger_metrics" \
    -c "\\password messenger_metrics"
'
