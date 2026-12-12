#!/usr/bin/env bash
set -euo pipefail

test -n "${DEPLOY_KEY:-}"
test -n "${KNOWN_HOSTS:-}"
if [[ ! "${DEPLOY_HOST:-}" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]]; then
  echo 'DEPLOY_HOST must be an IPv4 address or DNS hostname' >&2
  exit 1
fi
ssh_dir=$(mktemp -d)
trap 'rm -rf "$ssh_dir"' EXIT
chmod 700 "$ssh_dir"
printf '%s\n' "$DEPLOY_KEY" > "$ssh_dir/key"
printf '%s\n' "$KNOWN_HOSTS" > "$ssh_dir/known_hosts"
chmod 600 "$ssh_dir/key" "$ssh_dir/known_hosts"

for attempt in 1 2 3 4 5; do
  if ssh -i "$ssh_dir/key" -o BatchMode=yes -o IdentitiesOnly=yes \
    -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$ssh_dir/known_hosts" \
    -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 \
    "deploy@$DEPLOY_HOST" sudo -n /usr/local/sbin/messenger-dev-deploy | tee "$ssh_dir/result"; then
    sha=$(sed -n 's/^DEPLOYED_SHA=\([0-9a-f]\{40\}\)$/\1/p' "$ssh_dir/result" | tail -1)
    test -n "$sha"
    echo "sha=$sha" >> "${GITHUB_OUTPUT:?GITHUB_OUTPUT is required}"
    exit 0
  else
    pipeline_status=("${PIPESTATUS[@]}")
    # Retry SSH transport errors, not a failed deployment command or local output.
    test "${pipeline_status[1]}" = 0 || exit "${pipeline_status[1]}"
    test "${pipeline_status[0]}" = 255 || exit "${pipeline_status[0]}"
  fi
  if [ "$attempt" -lt 5 ]; then sleep 30; fi
done
exit 1
