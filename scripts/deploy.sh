#!/usr/bin/env bash
# Auditable deployment script for swiadek-dziejow.pl
# Usage:
#   ./scripts/deploy.sh [--dry-run] [--with-system] [--skip-pull] [--base-url URL]
#
# Never overwrites live CMS articles: backs up and verifies /var/lib/swiadek-dziejow-articles/articles.json
# before pulling code, writes html/deploy-manifest.json, optionally updates systemd + Nginx (with nginx -t),
# and runs scripts/smoke-test.mjs.

set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CMS_DATA_DIR="${ARTICLES_DATA_DIR:-/var/lib/swiadek-dziejow-articles}"
CMS_DATA_FILE="${CMS_DATA_DIR}/articles.json"
LEGACY_DATA_FILE="${REPO_DIR}/articles-cms/data/articles.json"
BACKUP_DIR="${ARTICLES_BACKUP_DIR:-/var/lib/swiadek-dziejow-articles/backups}"
BASE_URL="${SMOKE_BASE_URL:-https://swiadek-dziejow.pl}"
DRY_RUN=0
WITH_SYSTEM=0
SKIP_PULL=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift ;;
    --with-system) WITH_SYSTEM=1; shift ;;
    --skip-pull) SKIP_PULL=1; shift ;;
    --base-url) BASE_URL="$2"; shift 2 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

cd "$REPO_DIR"

PREVIOUS_SHA="$(git rev-parse HEAD)"
echo "[deploy] Repo: $REPO_DIR"
echo "[deploy] Current SHA: $PREVIOUS_SHA"

echo "[deploy] 1/6 Running harness & unit test preflight..."
node scripts/check-harness.mjs
npm test

if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "[deploy] --dry-run enabled; preflight passed without modifying production state."
  exit 0
fi

echo "[deploy] 2/6 Backing up & verifying CMS articles data..."
if [[ -f "$CMS_DATA_FILE" ]]; then
  node scripts/backup-articles.mjs --source "$CMS_DATA_FILE" --backup-dir "$BACKUP_DIR"
elif [[ -f "$LEGACY_DATA_FILE" ]]; then
  node scripts/backup-articles.mjs --source "$LEGACY_DATA_FILE" --backup-dir "$BACKUP_DIR" --migrate-to "$CMS_DATA_FILE"
fi

if [[ "$SKIP_PULL" -eq 0 ]]; then
  echo "[deploy] 3/6 Advancing main via fast-forward merge..."
  git fetch origin main
  git merge --ff-only origin/main
fi

DEPLOYED_SHA="$(git rev-parse HEAD)"
SHORT_SHA="$(git rev-parse --short=12 HEAD)"
DEPLOYED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
NODE_VER="$(node -v)"

echo "[deploy] 4/6 Writing html/deploy-manifest.json (SHA: $SHORT_SHA)..."
cat > "${REPO_DIR}/html/deploy-manifest.json" <<EOF
{
  "service": "swiadek-dziejow.pl",
  "git_sha": "${DEPLOYED_SHA}",
  "short_sha": "${SHORT_SHA}",
  "previous_sha": "${PREVIOUS_SHA}",
  "deployed_at": "${DEPLOYED_AT}",
  "node": "${NODE_VER}"
}
EOF
chmod 0644 "${REPO_DIR}/html/deploy-manifest.json"

if [[ "$WITH_SYSTEM" -eq 1 ]]; then
  echo "[deploy] 5/6 Updating systemd unit & Nginx configuration..."
  STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
  sudo mkdir -p /etc/nginx/snippets /var/backups/swiadek-nginx /var/www/historia-technologii-shell
  if [[ -d "${REPO_DIR}/deploy/historia-technologii-shell" ]]; then
    sudo install -m 0644 "${REPO_DIR}/deploy/historia-technologii-shell/"* /var/www/historia-technologii-shell/
  fi
  if [[ -f /etc/nginx/sites-available/swiadek-dziejow.pl ]]; then
    sudo cp -a /etc/nginx/sites-available/swiadek-dziejow.pl "/var/backups/swiadek-nginx/swiadek-dziejow.pl.${STAMP}.bak"
  fi
  if [[ -f /etc/nginx/sites-available/atlas.swiadek-dziejow.pl ]]; then
    sudo cp -a /etc/nginx/sites-available/atlas.swiadek-dziejow.pl "/var/backups/swiadek-nginx/atlas.swiadek-dziejow.pl.${STAMP}.bak"
  fi
  sudo install -m 0644 "${REPO_DIR}/deploy/nginx/snippets/swiadek-security-headers.conf" /etc/nginx/snippets/swiadek-security-headers.conf
  sudo install -m 0644 "${REPO_DIR}/deploy/nginx/snippets/swiadek-proxy-hide-sec.conf" /etc/nginx/snippets/swiadek-proxy-hide-sec.conf
  sudo install -m 0644 "${REPO_DIR}/deploy/nginx/swiadek-dziejow.pl.conf" /etc/nginx/sites-available/swiadek-dziejow.pl
  sudo install -m 0644 "${REPO_DIR}/deploy/nginx/atlas.swiadek-dziejow.pl.conf" /etc/nginx/sites-available/atlas.swiadek-dziejow.pl
  sudo install -m 0644 "${REPO_DIR}/deploy/systemd/swiadek-dziejow-articles.service" /etc/systemd/system/swiadek-dziejow-articles.service
  sudo systemctl daemon-reload
  sudo systemctl restart swiadek-dziejow-articles.service
  sudo nginx -t
  sudo systemctl reload nginx
else
  echo "[deploy] 5/6 Restarting swiadek-dziejow-articles.service..."
  sudo systemctl restart swiadek-dziejow-articles.service
fi

echo "[deploy] 6/6 Running post-deploy HTTP smoke test against ${BASE_URL}..."
if ! node scripts/smoke-test.mjs --base-url "$BASE_URL" --check-upstreams --require-hsts; then
  echo "[deploy] ERROR: Smoke test failed! Roll back immediately with:" >&2
  echo "  ./scripts/rollback.sh ${PREVIOUS_SHA}" >&2
  exit 1
fi

echo "[deploy] SUCCESS: Deployed ${DEPLOYED_SHA} (previous: ${PREVIOUS_SHA})."
