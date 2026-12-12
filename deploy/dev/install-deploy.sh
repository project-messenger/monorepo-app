#!/usr/bin/env bash
set -euo pipefail
test "$(id -u)" = 0
source_dir=$(cd "$(dirname "$0")" && pwd)
test -x /usr/bin/node
/usr/bin/node -e 'if (+process.versions.node.split(".")[0] !== 24 || +process.versions.node.split(".")[1] < 12) process.exit(1)'
command -v flock >/dev/null
command -v git >/dev/null
/usr/bin/node --input-type=module - "$source_dir/deploy.mts" <<'NODE'
import { pathToFileURL } from 'node:url';
const { readDeploymentConfig } = await import(pathToFileURL(process.argv[2]).href);
try { readDeploymentConfig('/etc/messenger-dev'); }
catch {
  console.error('Prepare /etc/messenger-dev/deploy.json owned by root with mode 600 in a protected root-owned directory');
  process.exit(1);
}
NODE
if id -nG deploy | tr ' ' '\n' | grep -qx docker; then
  echo 'Remove deploy from the docker group before enabling deployment' >&2
  exit 1
fi
install -d -m 755 /usr/local/lib/messenger-dev /var/lib/messenger-dev
install -o root -g root -m 644 "$source_dir/deploy.mts" /usr/local/lib/messenger-dev/deploy.mts
cat > /usr/local/sbin/messenger-dev-deploy <<'EOF'
#!/bin/sh
test "$#" = 0 || exit 2
exec /usr/bin/env -i PATH=/usr/bin:/bin HOME=/root /usr/bin/node /usr/local/lib/messenger-dev/deploy.mts deploy
EOF
chown root:root /usr/local/sbin/messenger-dev-deploy
chmod 755 /usr/local/sbin/messenger-dev-deploy
sudoers=$(mktemp)
trap 'rm -f "$sudoers"' EXIT
printf 'deploy ALL=(root) NOPASSWD: /usr/local/sbin/messenger-dev-deploy ""\n' > "$sudoers"
visudo -cf "$sudoers"
install -o root -g root -m 440 "$sudoers" /etc/sudoers.d/messenger-dev-deploy
