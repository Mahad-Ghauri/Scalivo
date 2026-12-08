#!/usr/bin/env bash
# Nightly backup: Mongo + Postgres + Redis into one dated archive, optional
# off-site copy with rclone, then retention.
#
#   ./scripts/backup.sh                 # by hand
#   crontab -e →  30 21 * * * /home/ubuntu/scalivo/deploy/scripts/backup.sh >> /var/backups/scalivo/backup.log 2>&1
#                 (21:30 UTC = 02:30 PKT, the quietest hour)
#
# Reads BACKUP_DIR, BACKUP_KEEP_DAYS, BACKUP_RCLONE_TARGET from deploy/.env.
# Restore: deploy/RESTORE.md.
#
# Not included on purpose: OpenWA's volume (WhatsApp sessions). It is a full
# browser profile holding live credentials; after a disaster each business
# re-links by scanning a QR, which is safer than restoring stale sessions.
set -euo pipefail

DEPLOY_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$DEPLOY_DIR"

get_env() { grep -E "^$1=" .env 2>/dev/null | head -n1 | cut -d= -f2- || true; }
BACKUP_DIR=$(get_env BACKUP_DIR); BACKUP_DIR=${BACKUP_DIR:-/var/backups/scalivo}
KEEP_DAYS=$(get_env BACKUP_KEEP_DAYS); KEEP_DAYS=${KEEP_DAYS:-14}
RCLONE_TARGET=$(get_env BACKUP_RCLONE_TARGET)

compose() { docker compose -f "$DEPLOY_DIR/docker-compose.prod.yml" "$@"; }

stamp=$(date -u +%Y%m%dT%H%M%SZ)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
umask 077
mkdir -p "$BACKUP_DIR"

echo "[$stamp] mongo"
# The password is read inside the container from its own env, so it never
# appears in this host's process list.
compose exec -T mongo sh -c \
  'mongodump --quiet --archive --gzip -u root -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin' \
  >"$work/mongo.archive.gz"

echo "[$stamp] postgres"
compose exec -T postgres pg_dump -U scalivo -d scalivo -Fc >"$work/postgres.dump"

echo "[$stamp] redis"
compose exec -T redis sh -c \
  'REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli --rdb /tmp/backup.rdb >/dev/null 2>&1 && cat /tmp/backup.rdb && rm -f /tmp/backup.rdb' \
  >"$work/redis.rdb"

# A dump that came back empty is a failed backup, not a small one.
for f in mongo.archive.gz postgres.dump redis.rdb; do
  [[ -s $work/$f ]] || { echo "backup failed: $f is empty" >&2; exit 1; }
done

archive="$BACKUP_DIR/scalivo-$stamp.tar.gz"
tar -czf "$archive" -C "$work" .
echo "[$stamp] wrote $archive ($(du -h "$archive" | cut -f1))"

if [[ -n $RCLONE_TARGET ]]; then
  rclone copy "$archive" "$RCLONE_TARGET/" --no-traverse
  rclone delete "$RCLONE_TARGET/" --min-age "${KEEP_DAYS}d" --include 'scalivo-*.tar.gz' || true
  echo "[$stamp] copied to $RCLONE_TARGET"
fi

find "$BACKUP_DIR" -maxdepth 1 -name 'scalivo-*.tar.gz' -mtime +"$KEEP_DAYS" -delete
echo "[$stamp] done"
