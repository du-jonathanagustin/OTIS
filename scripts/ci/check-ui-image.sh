#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
image="otis-ui-ci:$$-$(date +%s)"
cid=
if docker image inspect "$image" >/dev/null 2>&1; then
  echo "Refusing to overwrite $image" >&2
  exit 1
fi
cleanup() {
  if [[ -n "$cid" ]]; then docker rm -f "$cid" >/dev/null 2>&1 || true; fi
  docker image rm "$image" >/dev/null 2>&1 || true
}
trap cleanup EXIT
docker build --target runtime -t "$image" -f "$root/apps/watch-desk/Dockerfile" "$root/apps/watch-desk"
cid=$(docker run -d --network none --read-only --tmpfs /tmp:rw,noexec,nosuid,size=16m "$image")
ready=false
for _ in {1..30}; do
  if docker exec "$cid" wget -qO /tmp/health http://127.0.0.1:8080/healthz && docker exec "$cid" grep -qx ok /tmp/health; then
    ready=true
    break
  fi
  if [[ $(docker inspect -f '{{.State.Running}}' "$cid") != true ]]; then break; fi
  sleep 1
done
if [[ "$ready" != true ]]; then
  docker logs "$cid" >&2
  echo "UI runtime failed to start or become healthy" >&2
  exit 1
fi
docker exec "$cid" nginx -t
docker exec "$cid" sh -c 'wget -qO /tmp/index http://127.0.0.1:8080/ && grep -qi "<html" /tmp/index'
