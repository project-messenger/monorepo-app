#!/usr/bin/env bash
set -euo pipefail
test "$(id -u)" = 0
source_dir=$(cd "$(dirname "$0")" && pwd)
if id -nG deploy | tr ' ' '\n' | grep -qx docker; then
  echo 'Remove deploy from the docker group before enabling deployment' >&2
  exit 1
fi
install -d -m 755 /usr/local/lib/messenger-dev /var/lib/messenger-dev
install -o root -g root -m 644 "$source_dir/deploy.py" /usr/local/lib/messenger-dev/deploy.py
cat > /usr/local/sbin/messenger-dev-deploy <<'EOF'
#!/bin/sh
test "$#" = 0 || exit 2
exec /usr/bin/env -i PATH=/usr/bin:/bin HOME=/root /usr/bin/python3 /usr/local/lib/messenger-dev/deploy.py deploy
EOF
chown root:root /usr/local/sbin/messenger-dev-deploy
chmod 755 /usr/local/sbin/messenger-dev-deploy
sudoers=$(mktemp)
trap 'rm -f "$sudoers"' EXIT
printf 'deploy ALL=(root) NOPASSWD: /usr/local/sbin/messenger-dev-deploy ""\n' > "$sudoers"
visudo -cf "$sudoers"
install -o root -g root -m 440 "$sudoers" /etc/sudoers.d/messenger-dev-deploy
