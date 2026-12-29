#!/usr/bin/env bash
# Run on the Docker host. Keep the last complete snapshot if Docker fails mid-deploy.
set -euo pipefail
project=${1:-messenger-dev}
directory=${2:-/var/lib/messenger-dev/textfile}
network=${3:-/proc/net/dev}
tmp=$(mktemp "$directory/.docker.XXXXXX")
trap 'rm -f "$tmp"' EXIT

ids=$(docker ps -aq --no-trunc --filter "label=com.docker.compose.project=$project" \
  --filter 'label=com.docker.compose.oneoff=False')
if [[ -n "$ids" ]]; then
  format='{{index .Config.Labels "com.docker.compose.service"}} {{.State.Status}} {{with index .State "Health"}}{{.Status}}{{else}}none{{end}} {{.RestartCount}} {{.Id}}'
  printf '%s\n' "$ids" | xargs docker inspect --type container --format "$format" |
    while read -r service state health restarts id; do
      [[ "$service" =~ ^[a-zA-Z0-9._-]+$ ]]
      printf 'messenger_container_state{service="%s",state="%s",health="%s"} 1\n' "$service" "$state" "$health"
      # A new container starts its own counter, even when its service name stays the same.
      printf 'messenger_container_restarts_total{service="%s",container="%s"} %s\n' "$service" "$id" "$restarts"
    done > "$tmp"
fi
# /proc/net/dev inside a bridge-networked exporter describes its own network namespace.
awk -F '[: ]+' 'NR > 2 {
  sub(/^ +/, "")
  if ($1 ~ /^(lo|docker[0-9]+|br-.*|veth.*)$/) next
  if ($1 !~ /^[A-Za-z0-9_.-]+$/ || NF < 17) exit 1
  printf "node_network_receive_bytes_total{device=\"%s\"} %s\n", $1, $2
  printf "node_network_transmit_bytes_total{device=\"%s\"} %s\n", $1, $10
}' "$network" >> "$tmp"
printf 'messenger_host_snapshot_timestamp_seconds %s\n' "$(date +%s)" >> "$tmp"
chmod 644 "$tmp"
mv -f "$tmp" "$directory/docker.prom"
