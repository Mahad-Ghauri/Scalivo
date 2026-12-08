# Restoring a Scalivo backup

`scripts/backup.sh` writes `scalivo-<UTC-stamp>.tar.gz` containing:

| File | What | Restored with |
|---|---|---|
| `mongo.archive.gz` | every Mongo database (`mongodump --archive --gzip`) | `mongorestore` |
| `postgres.dump` | payments ledger + audit (`pg_dump -Fc`) | `pg_restore` |
| `redis.rdb` | queues, locks, dedupe keys | copy into the volume |

All commands run from `deploy/` on the VM. `dc` below means
`docker compose -f docker-compose.prod.yml`.

## 0. Stop the writers

```bash
dc stop backend web admin
mkdir -p /tmp/restore && tar -xzf /var/backups/scalivo/scalivo-<stamp>.tar.gz -C /tmp/restore
```

(From the off-site copy first, if the VM is new: `rclone copy r2:scalivo-backups/scalivo-<stamp>.tar.gz /var/backups/scalivo/`.)

## 1. Mongo

`--drop` replaces each collection with the backup's copy. Users and roles are
not touched (they live in `admin`, which is excluded).

```bash
dc exec -T mongo sh -c 'mongorestore --quiet --archive --gzip --drop --nsExclude "admin.*" \
  -u root -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin' < /tmp/restore/mongo.archive.gz
```

## 2. Postgres

```bash
dc exec -T postgres pg_restore -U scalivo -d scalivo --clean --if-exists --no-owner < /tmp/restore/postgres.dump
```

## 3. Redis (usually skip)

Redis holds short-lived state. After a restore of Mongo it is normally better to
start Redis **empty** than to replay old locks and queue positions. Only when
restoring to the exact moment of the backup:

Redis runs with AOF on, and with AOF on it **ignores** `dump.rdb` at start-up.
So load the snapshot with AOF off once, switch AOF on (Redis then writes a
fresh AOF from what it loaded), and only then start the real container:

```bash
dc stop redis
# Move the current AOF aside (kept, not deleted) and drop the snapshot in.
docker run --rm -v scalivo_redis-data:/data -v /tmp/restore:/r alpine \
  sh -c 'mv /data/appendonlydir /data/appendonlydir.before-restore && cp /r/redis.rdb /data/dump.rdb'
docker run -d --name redis-restore -v scalivo_redis-data:/data redis:7-alpine redis-server --appendonly no
sleep 2 && docker exec redis-restore redis-cli config set appendonly yes
sleep 5 && docker exec redis-restore redis-cli shutdown; docker rm -f redis-restore
dc start redis
```

Once the stack is healthy, delete `appendonlydir.before-restore` from the volume.

## 4. Start and check

```bash
dc up -d
curl -s https://<API_DOMAIN>/health      # every check "ok": true
rm -rf /tmp/restore
```

WhatsApp sessions are not in backups (see `scripts/backup.sh`). If OpenWA's
volume was lost too, each business re-links from the app: Settings → WhatsApp →
scan the QR.

## Rehearse it

A backup that has never been restored is a hope, not a backup. Once a month:
restore the latest archive into a throwaway stack on any machine with Docker
(`docker compose -p restore-test …`) and check a known booking exists.
