#!/usr/bin/env bash
# Roll the app containers to an image tag, on the VM.
#
#   ./scripts/deploy.sh <tag>      # e.g. a git SHA pushed by the deploy workflow
#   ./scripts/deploy.sh latest
#
# Rollback is the same command with the previous tag (printed below and kept
# in .deploy-history). Databases and OpenWA are not touched unless their own
# definitions changed.
set -euo pipefail

TAG=${1:?usage: deploy.sh <image-tag>}
[[ $TAG =~ ^[A-Za-z0-9._-]+$ ]] || { echo "bad tag: $TAG" >&2; exit 1; }

DEPLOY_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$DEPLOY_DIR"
compose() { docker compose -f docker-compose.prod.yml "$@"; }

previous=$(grep -E '^SCALIVO_TAG=' .env | cut -d= -f2- || true)
echo "deploying $TAG (was ${previous:-unset})"

tmp=$(mktemp)
if grep -qE '^SCALIVO_TAG=' .env; then
  awk -v v="$TAG" 'BEGIN{FS=OFS="="} $1=="SCALIVO_TAG"{$0="SCALIVO_TAG="v} {print}' .env >"$tmp"
else
  cat .env >"$tmp"; echo "SCALIVO_TAG=$TAG" >>"$tmp"
fi
cat "$tmp" >.env && rm -f "$tmp"
echo "$(date -u +%FT%TZ) $TAG (previous ${previous:-unset})" >>.deploy-history

compose pull backend web admin
compose up -d --remove-orphans

echo "waiting for the API..."
for _ in $(seq 1 30); do
  status=$(compose exec -T backend node -e \
    "fetch('http://127.0.0.1:3000/health').then(r=>r.json()).then(j=>console.log(JSON.stringify(j))).catch(()=>process.exit(1))" 2>/dev/null || true)
  if [[ -n $status ]]; then
    echo "health: $status"
    exit 0
  fi
  sleep 5
done
echo "backend did not answer within 150 s; roll back with: ./scripts/deploy.sh ${previous:-<previous-tag>}" >&2
exit 1
