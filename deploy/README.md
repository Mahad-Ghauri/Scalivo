# deploy/

Production stack for one VM (Oracle Cloud Always Free Ampere A1, or any 4 GB+
Ubuntu VPS): Docker Compose + Caddy. Full walkthrough: `docs/DEPLOYMENT.md`.

```bash
./scripts/bootstrap-vm.sh                       # once per VM: Docker, firewall, swap
cp .env.example .env && ./scripts/init-secrets.sh
nano .env                                       # domains, JazzCash, R2, …
alias dc='docker compose -f docker-compose.prod.yml'
dc up -d openwa && dc exec openwa cat /app/data/.api-key   # → OPENWA_API_KEY in .env
dc build backend admin && dc up -d backend admin caddy  # API first: the web build reads it
dc build web && dc up -d                        # or: ./scripts/deploy.sh <tag> with CI images
```

| File | Purpose |
|---|---|
| `docker-compose.prod.yml` | mongo (rs0 + auth), redis, postgres, openwa, backend, web, admin, caddy |
| `Caddyfile` | HTTPS for `WEB_DOMAIN`, `API_DOMAIN`, `ADMIN_DOMAIN` |
| `.env.example` | every setting, with how to obtain it |
| `mongo-init/` | creates the backend's least-privilege Mongo user on first boot |
| `scripts/init-secrets.sh` | random passwords/secrets + Mongo keyfile (idempotent) |
| `scripts/bootstrap-vm.sh` | VM preparation, incl. Oracle's iptables quirk |
| `scripts/backup.sh` | nightly Mongo + Postgres + Redis archive, optional rclone off-site |
| `scripts/deploy.sh` | roll app containers to an image tag; also the rollback |
| `RESTORE.md` | tested restore procedure |

Only Caddy publishes ports (80/443). OpenWA listens on the VM's loopback for an
SSH tunnel; the databases publish nothing. Run exactly one backend and one
OpenWA: the background jobs and session auto-start assume a single instance.
