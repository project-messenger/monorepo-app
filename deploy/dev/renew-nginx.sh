#!/bin/sh
set -eu
compose() {
  /usr/bin/docker compose --env-file /etc/messenger-dev/stack.env \
    -f /opt/messenger-dev/stack/deploy/dev/compose.yml "$@"
}
compose exec -T nginx nginx -t
compose exec -T nginx nginx -s reload
