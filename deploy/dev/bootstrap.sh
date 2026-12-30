#!/usr/bin/env bash
set -euo pipefail

# First launch with an already issued IP certificate. Run from the delivered checkout.
test "$(id -u)" = 0 || { echo 'Run with sudo' >&2; exit 1; }
image=${1:?Pass the loaded API image tag}
deploy_public_key=${2:-}
mail_auth_source=${3:-}
source_root=$(cd "$(dirname "$0")/../.." && pwd)
target=/opt/messenger-dev/stack
test "$source_root" != "$target"
test -r /etc/letsencrypt/live/slack-dev-ip/fullchain.pem
test -r /etc/letsencrypt/live/slack-dev-ip/privkey.pem
docker image inspect "$image" >/dev/null
install -d -m 755 "$target/deploy/dev/nginx" "$target/apps/api/migrations"
cp -a "$source_root/deploy/dev/." "$target/deploy/dev/"
cp -a "$source_root/apps/api/migrations/." "$target/apps/api/migrations/"
chown -R root:root "$target"
install -d -m 700 /etc/messenger-dev
install -d -m 755 /var/lib/messenger-dev/acme
if [[ ! -e /etc/messenger-dev/stack.env ]]; then
  # Generate only on the first launch; never replace credentials for an existing volume.
  umask 077
  password=$(openssl rand -hex 32)
  cat > /etc/messenger-dev/stack.env <<EOF
API_IMAGE=$image
API_DOMAIN=95.182.102.76
CORS_ORIGIN=http://localhost:3000
POSTGRES_DB=messenger
POSTGRES_USER=messenger
POSTGRES_PASSWORD=$password
TLS_CERTS_DIR=/etc/letsencrypt
TLS_CERT_PATH=live/slack-dev-ip
ACME_WEBROOT=/var/lib/messenger-dev/acme
EOF
  unset password
fi
chmod 600 /etc/messenger-dev/stack.env
bash "$source_root/deploy/dev/prepare-monitoring.sh"
if [[ ! -e /etc/messenger-dev/mail.htpasswd ]]; then
  if [[ -n "$mail_auth_source" ]]; then
    install -m 644 "$mail_auth_source" /etc/messenger-dev/mail.htpasswd
  else
    umask 077
    mail_password=$(openssl rand -hex 24)
    printf 'Login: dev\nPassword: %s\n' "$mail_password" > /etc/messenger-dev/mail-access
    mail_hash=$(printf '%s' "$mail_password" | openssl passwd -apr1 -stdin)
    printf 'dev:%s\n' "$mail_hash" > /etc/messenger-dev/mail.htpasswd
    unset mail_password mail_hash
    # The Nginx worker reads the hash; the parent directory stays root-only on the host.
    chmod 644 /etc/messenger-dev/mail.htpasswd
  fi
fi
compose() {
  docker compose --env-file /etc/messenger-dev/stack.env \
    -f "$target/deploy/dev/compose.yml" "$@"
}
compose config --quiet
compose up -d --wait --wait-timeout 180 postgres redis
bash "$target/deploy/dev/monitoring/prepare-postgres.sh" "$(compose ps -q postgres)"
compose run --rm migrate
compose up -d --wait --wait-timeout 180
# Re-run the image's template rendering when only a mounted template changed.
compose up -d --no-deps --force-recreate --wait --wait-timeout 60 nginx
compose exec -T nginx nginx -t
install -m 755 "$target/deploy/dev/renew-nginx.sh" /etc/letsencrypt/renewal-hooks/deploy/slack-dev-nginx
if [[ -n "$deploy_public_key" ]]; then
  ssh-keygen -lf "$deploy_public_key" >/dev/null
  if ! id deploy >/dev/null 2>&1; then
    useradd --create-home --shell /bin/bash deploy
  fi
  deploy_home=$(getent passwd deploy | cut -d: -f6)
  install -d -m 700 -o deploy -g deploy "$deploy_home/.ssh"
  # This dedicated key can upload files, but cannot forward connections or allocate a TTY.
  # Docker/sudo permissions belong to KAN-49, once the deployment command is defined.
  authorized_key="restrict $(cat "$deploy_public_key")"
  touch "$deploy_home/.ssh/authorized_keys"
  if ! grep -Fqx "$authorized_key" "$deploy_home/.ssh/authorized_keys"; then
    printf '%s\n' "$authorized_key" >> "$deploy_home/.ssh/authorized_keys"
  fi
  chown deploy:deploy "$deploy_home/.ssh/authorized_keys"
  chmod 600 "$deploy_home/.ssh/authorized_keys"
  install -d -m 750 -o deploy -g deploy /opt/messenger-dev/incoming
fi
curl --fail --silent --show-error https://95.182.102.76/api/health
compose exec -T api node --input-type=module - https://95.182.102.76 < "$target/deploy/dev/verify-api.mjs"
compose ps -a
