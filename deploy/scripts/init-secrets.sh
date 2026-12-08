#!/usr/bin/env bash
# Fills the GENERATED secrets in deploy/.env and creates the Mongo keyfile.
#
#   cd deploy && cp .env.example .env && ./scripts/init-secrets.sh
#
# Idempotent: a value that is already set is left alone, so re-running it never
# rotates a live password (which would lock the backend out of its databases).
set -euo pipefail

cd "$(dirname "$0")/.."
ENV_FILE=.env
[[ -f $ENV_FILE ]] || { echo "No $ENV_FILE. Run: cp .env.example .env" >&2; exit 1; }
command -v openssl >/dev/null || { echo "openssl is required" >&2; exit 1; }

GENERATED=(MONGO_ROOT_PASSWORD MONGO_APP_PASSWORD REDIS_PASSWORD POSTGRES_PASSWORD
  JWT_SECRET WEB_INTERNAL_SECRET OPENWA_WEBHOOK_SECRET)

umask 077
for key in "${GENERATED[@]}"; do
  current=$(grep -E "^${key}=" "$ENV_FILE" | head -n1 | cut -d= -f2- || true)
  if [[ -n $current ]]; then
    echo "kept      $key"
    continue
  fi
  value=$(openssl rand -hex 32)
  tmp=$(mktemp)
  if grep -qE "^${key}=" "$ENV_FILE"; then
    awk -v k="$key" -v v="$value" 'BEGIN{FS=OFS="="} $1==k{$0=k"="v} {print}' "$ENV_FILE" >"$tmp"
  else
    cat "$ENV_FILE" >"$tmp"
    printf '%s=%s\n' "$key" "$value" >>"$tmp"
  fi
  cat "$tmp" >"$ENV_FILE" && rm -f "$tmp"
  echo "generated $key"
done
chmod 600 "$ENV_FILE"

# Mongo refuses a keyfile that is group/world-readable or not owned by its own
# user (uid 999 inside the official image).
mkdir -p secrets
chmod 700 secrets
if [[ ! -s secrets/mongo-keyfile ]]; then
  openssl rand -base64 756 >secrets/mongo-keyfile
  echo "generated secrets/mongo-keyfile"
else
  echo "kept      secrets/mongo-keyfile"
fi
chmod 400 secrets/mongo-keyfile
if [[ $(uname -s) == Linux ]]; then
  if [[ $(id -u) -eq 0 ]]; then chown 999:999 secrets/mongo-keyfile; else sudo chown 999:999 secrets/mongo-keyfile; fi
  # The secrets folder is mounted into the backend, which runs as uid 1000
  # (node); mongo reads its keyfile as uid 999. Let both traverse the folder.
  chmod 711 secrets
fi

echo
echo "Still to fill by hand in $ENV_FILE: domains, ACME_EMAIL, IMAGE_PREFIX,"
echo "OPENWA_API_KEY (after OpenWA's first boot), JazzCash, R2, Gemini, Google."
