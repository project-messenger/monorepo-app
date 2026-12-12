#!/usr/bin/env bash
set -euo pipefail

# One-time administrative preparation; the deployment key cannot read this secret.
test "$(id -u)" = 0 || { echo 'Run with sudo' >&2; exit 1; }
install -d -m 700 /etc/messenger-dev
secret=/etc/messenger-dev/grafana-admin-password
if [[ ! -e "$secret" ]]; then
  umask 077
  openssl rand -hex 32 > "$secret"
fi
test -s "$secret"
# The official Grafana image runs as UID 472; the host parent directory is root-only.
chown 472:472 "$secret"
chmod 400 "$secret"
echo 'Grafana password file prepared; its value was not printed.'
