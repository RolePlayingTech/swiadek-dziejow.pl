#!/usr/bin/env bash
# One-command rollback for swiadek-dziejow.pl (invoked directly by operators or
# automatically by scripts/deploy.sh on validation/smoke failure).
#
# Usage:
#   ./scripts/rollback.sh [TARGET_SHA] [--restore-articles BACKUP_JSON] [--restore-nginx STAMP] [--base-url URL] [--skip-smoke]
#
# Note: Live CMS data (/var/lib/swiadek-dziejow-articles/articles.json) is NEVER touched
# unless --restore-articles is explicitly passed by an operator.

set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MANIFEST="${REPO_DIR}/html/deploy-manifest.json"
CMS_DATA_DIR="${ARTICLES_DATA_DIR:-/var/lib/swiadek-dziejow-articles}"
CMS_DATA_FILE="${CMS_DATA_DIR}/articles.json"
BASE_URL="${SMOKE_BASE_URL:-https://swiadek-dziejow.pl}"
CMS_SVC_USER="${DEPLOY_CMS_USER:-swiadek-cms}"
NODE_BIN="$(command -v node)"

SUDO_CMD="${DEPLOY_SUDO_CMD-sudo}"
SYSTEMCTL_CMD="${DEPLOY_SYSTEMCTL_CMD:-systemctl}"
NGINX_CMD="${DEPLOY_NGINX_CMD:-nginx}"
NGINX_SITES_DIR="${DEPLOY_NGINX_SITES_DIR:-/etc/nginx/sites-available}"
NGINX_SNIPPETS_DIR="${DEPLOY_NGINX_SNIPPETS_DIR:-/etc/nginx/snippets}"
NGINX_BACKUP_DIR="${DEPLOY_NGINX_BACKUP_DIR:-/var/backups/swiadek-nginx}"
SYSTEMD_DIR="${DEPLOY_SYSTEMD_DIR:-/etc/systemd/system}"
SBIN_DIR="${DEPLOY_SBIN_DIR:-/usr/local/sbin}"

TARGET_SHA=""
RESTORE_ARTICLES=""
RESTORE_NGINX=""
SKIP_SMOKE=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --restore-articles) RESTORE_ARTICLES="$2"; shift 2 ;;
    --restore-nginx) RESTORE_NGINX="$2"; shift 2 ;;
    --base-url) BASE_URL="$2"; shift 2 ;;
    --skip-smoke) SKIP_SMOKE=1; shift ;;
    -*) echo "[rollback] Unknown option: $1" >&2; exit 2 ;;
    *) TARGET_SHA="$1"; shift ;;
  esac
done

run_priv() {
  if [[ -n "$SUDO_CMD" ]]; then
    "$SUDO_CMD" "$@"
  else
    "$@"
  fi
}

has_direct_cms_restore_access() {
  local target_dir
  target_dir="$(dirname "$CMS_DATA_FILE")"
  if [[ -d "$target_dir" ]]; then
    [[ -r "$target_dir" && -w "$target_dir" && -x "$target_dir" ]] || return 1
  else
    local parent_dir
    parent_dir="$(dirname "$target_dir")"
    [[ -w "$parent_dir" && -x "$parent_dir" ]] || return 1
  fi
  if [[ -e "$CMS_DATA_FILE" ]]; then
    [[ -r "$CMS_DATA_FILE" && -w "$CMS_DATA_FILE" ]] || return 1
  fi
  [[ -r "$RESTORE_ARTICLES" && -r "${RESTORE_ARTICLES}.sha256" ]] || return 1
  return 0
}

run_as_cms() {
  if [[ -n "$SUDO_CMD" ]] && id -u "$CMS_SVC_USER" >/dev/null 2>&1; then
    run_priv -u "$CMS_SVC_USER" "$@"
  elif [[ -n "$SUDO_CMD" ]]; then
    run_priv "$@"
  else
    "$@"
  fi
}

cd "$REPO_DIR"

CURRENT_SHA="$(git rev-parse HEAD)"

if [[ -z "$TARGET_SHA" && -f "$MANIFEST" ]]; then
  TARGET_SHA="$(node -e 'const fs=require("fs"); const m=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); process.stdout.write(m.previous_sha||"");' "$MANIFEST")"
fi

if [[ -z "$TARGET_SHA" ]]; then
  echo "Usage: ./scripts/rollback.sh <TARGET_SHA> [--restore-articles BACKUP_JSON] [--restore-nginx STAMP]" >&2
  exit 2
fi

echo "[rollback] Rolling back repository code to ${TARGET_SHA}..."
git reset --hard "$TARGET_SHA"

RESOLVED_SHA="$(git rev-parse HEAD)"
SHORT_SHA="$(git rev-parse --short=12 HEAD)"
ROLLED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
NODE_VER="$(node -v)"

mkdir -p "${REPO_DIR}/html"
cat > "$MANIFEST" <<EOF
{
  "service": "swiadek-dziejow.pl",
  "git_sha": "${RESOLVED_SHA}",
  "short_sha": "${SHORT_SHA}",
  "previous_sha": "${CURRENT_SHA}",
  "rolled_back_from": "${CURRENT_SHA}",
  "deployed_at": "${ROLLED_AT}",
  "node": "${NODE_VER}"
}
EOF
chmod 0644 "$MANIFEST"

if [[ -n "$RESTORE_ARTICLES" ]]; then
  echo "[rollback] Explicitly restoring CMS articles from ${RESTORE_ARTICLES}..."
  if has_direct_cms_restore_access; then
    "$NODE_BIN" "${REPO_DIR}/scripts/backup-articles.mjs" --restore "$RESTORE_ARTICLES" --target "$CMS_DATA_FILE"
  else
    run_as_cms "$NODE_BIN" "${REPO_DIR}/scripts/backup-articles.mjs" --restore "$RESTORE_ARTICLES" --target "$CMS_DATA_FILE"
  fi
fi

if [[ -n "$RESTORE_NGINX" ]]; then
  echo "[rollback] Restoring system/Nginx configs from stamp ${RESTORE_NGINX}..."
  SNAP_DIR="${NGINX_BACKUP_DIR}/${RESTORE_NGINX}"
  if [[ -d "$SNAP_DIR" ]]; then
    if [[ -d "${SNAP_DIR}/sites" ]]; then
      for f in "${SNAP_DIR}/sites/"*; do
        [[ -f "$f" ]] && run_priv cp -a "$f" "${NGINX_SITES_DIR}/$(basename "$f")"
      done
    fi
    if [[ -d "${SNAP_DIR}/snippets" ]]; then
      for existing_snip in "${NGINX_SNIPPETS_DIR}"/swiadek-*.conf; do
        [[ -f "$existing_snip" || -L "$existing_snip" ]] && run_priv rm -f "$existing_snip"
      done
      for f in "${SNAP_DIR}/snippets/"*; do
        [[ -f "$f" ]] && run_priv cp -a "$f" "${NGINX_SNIPPETS_DIR}/$(basename "$f")"
      done
    fi
    if [[ -d "${SNAP_DIR}/systemd" ]]; then
      # Narrow removal strictly to unit files so drop-in directories (swiadek-*.service.d/)
      # never break rollback under `set -e` and remain intact.
      for existing_unit in "${SYSTEMD_DIR}"/swiadek-*.service "${SYSTEMD_DIR}"/swiadek-*.timer; do
        [[ -f "$existing_unit" || -L "$existing_unit" ]] && run_priv rm -f "$existing_unit"
      done
      for f in "${SNAP_DIR}/systemd/"swiadek-*.service "${SNAP_DIR}/systemd/"swiadek-*.timer; do
        [[ -f "$f" ]] && run_priv cp -a "$f" "${SYSTEMD_DIR}/$(basename "$f")"
      done
      run_priv "$SYSTEMCTL_CMD" daemon-reload
    fi
    if [[ -d "${SNAP_DIR}/sbin" ]]; then
      for existing_bin in "${SBIN_DIR}"/swiadek-*.sh; do
        [[ -f "$existing_bin" || -L "$existing_bin" ]] && run_priv rm -f "$existing_bin"
      done
      for f in "${SNAP_DIR}/sbin/"*; do
        [[ -f "$f" ]] && run_priv cp -a "$f" "${SBIN_DIR}/$(basename "$f")"
      done
    fi
  else
    if [[ -f "${NGINX_BACKUP_DIR}/swiadek-dziejow.pl.${RESTORE_NGINX}.bak" ]]; then
      run_priv cp -a "${NGINX_BACKUP_DIR}/swiadek-dziejow.pl.${RESTORE_NGINX}.bak" "${NGINX_SITES_DIR}/swiadek-dziejow.pl"
    fi
    if [[ -f "${NGINX_BACKUP_DIR}/atlas.swiadek-dziejow.pl.${RESTORE_NGINX}.bak" ]]; then
      run_priv cp -a "${NGINX_BACKUP_DIR}/atlas.swiadek-dziejow.pl.${RESTORE_NGINX}.bak" "${NGINX_SITES_DIR}/atlas.swiadek-dziejow.pl"
    fi
  fi
  run_priv "$NGINX_CMD" -t
  run_priv "$SYSTEMCTL_CMD" reload nginx
  if [[ -f /var/www/swiadek-milionerzy-1923/.next/standalone/server.js || "${DEPLOY_RESTART_SATELLITES:-0}" -eq 1 ]]; then
    run_priv "$SYSTEMCTL_CMD" restart swiadek-milionerzy-1923.service || true
  fi
  if [[ -f /var/www/swiadek-wielki-trebusz/.next/standalone/server.js || "${DEPLOY_RESTART_SATELLITES:-0}" -eq 1 ]]; then
    run_priv "$SYSTEMCTL_CMD" restart swiadek-wielki-trebusz.service || true
  fi
fi

run_priv "$SYSTEMCTL_CMD" restart swiadek-dziejow-articles.service

if [[ "$SKIP_SMOKE" -eq 0 ]]; then
  echo "[rollback] Verifying service health..."
  if [[ -n "${DEPLOY_SMOKE_CMD:-}" ]]; then
    $DEPLOY_SMOKE_CMD --base-url "$BASE_URL"
  else
    node "${REPO_DIR}/scripts/smoke-test.mjs" --base-url "$BASE_URL"
  fi
fi

echo "[rollback] Rollback to ${RESOLVED_SHA} completed."
