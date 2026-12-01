#!/usr/bin/env bash
# One-command rollback for swiadek-dziejow.pl
# Usage:
#   ./scripts/rollback.sh [TARGET_SHA] [--restore-articles BACKUP_JSON] [--restore-nginx STAMP]

set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MANIFEST="${REPO_DIR}/html/deploy-manifest.json"
CMS_DATA_FILE="${ARTICLES_DATA_DIR:-/var/lib/swiadek-dziejow-articles}/articles.json"
BASE_URL="${SMOKE_BASE_URL:-https://swiadek-dziejow.pl}"
TARGET_SHA=""
RESTORE_ARTICLES=""
RESTORE_NGINX=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --restore-articles) RESTORE_ARTICLES="$2"; shift 2 ;;
    --restore-nginx) RESTORE_NGINX="$2"; shift 2 ;;
    --base-url) BASE_URL="$2"; shift 2 ;;
    -*) echo "Unknown option: $1" >&2; exit 2 ;;
    *) TARGET_SHA="$1"; shift ;;
  esac
done

cd "$REPO_DIR"

if [[ -z "$TARGET_SHA" && -f "$MANIFEST" ]]; then
  TARGET_SHA="$(node -e 'const fs=require("fs"); const m=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); process.stdout.write(m.previous_sha||"");' "$MANIFEST")"
fi

if [[ -z "$TARGET_SHA" ]]; then
  echo "Usage: ./scripts/rollback.sh <TARGET_SHA>" >&2
  exit 2
fi

echo "[rollback] Rolling back repository code to ${TARGET_SHA}..."
git reset --hard "$TARGET_SHA"

if [[ -n "$RESTORE_ARTICLES" ]]; then
  echo "[rollback] Restoring CMS articles from ${RESTORE_ARTICLES}..."
  node "${REPO_DIR}/scripts/backup-articles.mjs" --restore "$RESTORE_ARTICLES" --target "$CMS_DATA_FILE"
fi

if [[ -n "$RESTORE_NGINX" ]]; then
  echo "[rollback] Restoring Nginx configs from stamp ${RESTORE_NGINX}..."
  if [[ -f "/var/backups/swiadek-nginx/swiadek-dziejow.pl.${RESTORE_NGINX}.bak" ]]; then
    sudo cp -a "/var/backups/swiadek-nginx/swiadek-dziejow.pl.${RESTORE_NGINX}.bak" /etc/nginx/sites-available/swiadek-dziejow.pl
  fi
  if [[ -f "/var/backups/swiadek-nginx/atlas.swiadek-dziejow.pl.${RESTORE_NGINX}.bak" ]]; then
    sudo cp -a "/var/backups/swiadek-nginx/atlas.swiadek-dziejow.pl.${RESTORE_NGINX}.bak" /etc/nginx/sites-available/atlas.swiadek-dziejow.pl
  fi
  sudo nginx -t
  sudo systemctl reload nginx
fi

sudo systemctl restart swiadek-dziejow-articles.service

echo "[rollback] Verifying service health..."
node "${REPO_DIR}/scripts/smoke-test.mjs" --base-url "$BASE_URL"
echo "[rollback] Rollback to ${TARGET_SHA} completed."
