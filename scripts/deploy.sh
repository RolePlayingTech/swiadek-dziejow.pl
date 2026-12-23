#!/usr/bin/env bash
# Atomic, auditable deployment script for swiadek-dziejow.pl with pre-merge staging
# verification and automatic rollback on Nginx/systemd/smoke-test failure.
#
# Usage:
#   ./scripts/deploy.sh [--dry-run] [--with-system] [--skip-pull] [--base-url URL] [--target-ref REF]
#
# Safety invariants:
# 1. Fetches target SHA first and runs check-harness + unit tests inside an isolated
#    git worktree BEFORE mutating the live repository checkout.
# 2. Never overwrites /var/lib/swiadek-dziejow-articles/articles.json during deploy OR auto-rollback.
# 3. Stages Nginx/systemd backups and validates `nginx -t` + HTTP smoke tests; automatically
#    rolls back code, deploy-manifest.json, systemd units, and Nginx configs on any failure.

set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CMS_DATA_DIR="${ARTICLES_DATA_DIR:-/var/lib/swiadek-dziejow-articles}"
CMS_DATA_FILE="${CMS_DATA_DIR}/articles.json"
LEGACY_DATA_FILE="${REPO_DIR}/articles-cms/data/articles.json"
BACKUP_DIR="${ARTICLES_BACKUP_DIR:-${CMS_DATA_DIR}/backups}"
BASE_URL="${SMOKE_BASE_URL:-https://swiadek-dziejow.pl}"
CMS_SVC_USER="${DEPLOY_CMS_USER:-swiadek-cms}"
NODE_BIN="$(command -v node)"

GIT_REMOTE="${DEPLOY_GIT_REMOTE:-origin}"
GIT_BRANCH="${DEPLOY_GIT_BRANCH:-main}"
SUDO_CMD="${DEPLOY_SUDO_CMD-sudo}"
SYSTEMCTL_CMD="${DEPLOY_SYSTEMCTL_CMD:-systemctl}"
NGINX_CMD="${DEPLOY_NGINX_CMD:-nginx}"
NGINX_SITES_DIR="${DEPLOY_NGINX_SITES_DIR:-/etc/nginx/sites-available}"
NGINX_SNIPPETS_DIR="${DEPLOY_NGINX_SNIPPETS_DIR:-/etc/nginx/snippets}"
NGINX_BACKUP_DIR="${DEPLOY_NGINX_BACKUP_DIR:-/var/backups/swiadek-nginx}"
SYSTEMD_DIR="${DEPLOY_SYSTEMD_DIR:-/etc/systemd/system}"
SBIN_DIR="${DEPLOY_SBIN_DIR:-/usr/local/sbin}"

DRY_RUN=0
WITH_SYSTEM=0
SKIP_PULL=0
TARGET_REF=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift ;;
    --with-system) WITH_SYSTEM=1; shift ;;
    --skip-pull) SKIP_PULL=1; shift ;;
    --base-url) BASE_URL="$2"; shift 2 ;;
    --target-ref) TARGET_REF="$2"; shift 2 ;;
    *) echo "[deploy] Unknown option: $1" >&2; exit 2 ;;
  esac
done

run_priv() {
  if [[ -n "$SUDO_CMD" ]]; then
    "$SUDO_CMD" "$@"
  else
    "$@"
  fi
}

has_direct_cms_access() {
  if [[ -d "$CMS_DATA_DIR" ]]; then
    [[ -r "$CMS_DATA_DIR" && -w "$CMS_DATA_DIR" && -x "$CMS_DATA_DIR" ]] || return 1
  else
    local parent_dir
    parent_dir="$(dirname "$CMS_DATA_DIR")"
    [[ -w "$parent_dir" && -x "$parent_dir" ]] || return 1
  fi
  if [[ -e "$CMS_DATA_FILE" ]]; then
    [[ -r "$CMS_DATA_FILE" && -w "$CMS_DATA_FILE" ]] || return 1
  fi
  if [[ -d "$BACKUP_DIR" ]]; then
    [[ -r "$BACKUP_DIR" && -w "$BACKUP_DIR" && -x "$BACKUP_DIR" ]] || return 1
  else
    local backup_parent
    backup_parent="$(dirname "$BACKUP_DIR")"
    [[ -w "$backup_parent" && -x "$backup_parent" ]] || return 1
  fi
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

if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "[deploy] ERROR: Working tree in ${REPO_DIR} has uncommitted tracked changes. Aborting." >&2
  exit 1
fi

PREVIOUS_SHA="$(git rev-parse HEAD)"
STAGE_WORKTREE=""
MANIFEST_FILE="${REPO_DIR}/html/deploy-manifest.json"
MANIFEST_BAK="$(mktemp "${TMPDIR:-/tmp}/swiadek-manifest-bak.XXXXXX")"
HAD_MANIFEST=0
if [[ -f "$MANIFEST_FILE" ]]; then
  cp -a "$MANIFEST_FILE" "$MANIFEST_BAK"
  HAD_MANIFEST=1
fi

SYSTEM_BACKUP_STAMP=""
MUTATION_STARTED=0
ROLLBACK_IN_PROGRESS=0

cleanup() {
  if [[ -n "$STAGE_WORKTREE" && -d "$STAGE_WORKTREE" ]]; then
    git worktree remove --force "$STAGE_WORKTREE" >/dev/null 2>&1 || rm -rf "$STAGE_WORKTREE"
  fi
  rm -f "$MANIFEST_BAK"
}
trap cleanup EXIT

auto_rollback() {
  local reason="$1"
  if [[ "$ROLLBACK_IN_PROGRESS" -eq 1 ]]; then
    return
  fi
  ROLLBACK_IN_PROGRESS=1
  echo "[deploy] ERROR: ${reason}" >&2
  echo "[deploy] Initiating automatic rollback to ${PREVIOUS_SHA} (live CMS articles untouched)..." >&2

  git merge --abort >/dev/null 2>&1 || true
  local rb_args=("$PREVIOUS_SHA" "--base-url" "$BASE_URL" "--skip-smoke")
  if [[ -n "$SYSTEM_BACKUP_STAMP" ]]; then
    rb_args+=("--restore-nginx" "$SYSTEM_BACKUP_STAMP")
  fi

  if "${REPO_DIR}/scripts/rollback.sh" "${rb_args[@]}"; then
    if [[ "$HAD_MANIFEST" -eq 1 && -f "$MANIFEST_BAK" ]]; then
      cp -a "$MANIFEST_BAK" "$MANIFEST_FILE"
      chmod 0644 "$MANIFEST_FILE" || true
    elif [[ "$HAD_MANIFEST" -eq 0 ]]; then
      rm -f "$MANIFEST_FILE"
    fi
    echo "[deploy] Automatic rollback to ${PREVIOUS_SHA} succeeded." >&2
  else
    echo "[deploy] CRITICAL: Automatic rollback encountered errors; inspect host immediately!" >&2
  fi
}

echo "[deploy] Repo: ${REPO_DIR}"
echo "[deploy] Current SHA: ${PREVIOUS_SHA}"

if [[ "$SKIP_PULL" -eq 0 ]]; then
  echo "[deploy] 1/7 Fetching ${GIT_REMOTE}/${GIT_BRANCH}..."
  git fetch "$GIT_REMOTE" "$GIT_BRANCH"
  RESOLVE_REF="${TARGET_REF:-${GIT_REMOTE}/${GIT_BRANCH}}"
  TARGET_SHA="$(git rev-parse "$RESOLVE_REF")"
  if ! git merge-base --is-ancestor "$PREVIOUS_SHA" "$TARGET_SHA"; then
    echo "[deploy] ERROR: Target ${TARGET_SHA} is not a fast-forward descendant of ${PREVIOUS_SHA}." >&2
    exit 1
  fi
else
  RESOLVE_REF="${TARGET_REF:-HEAD}"
  TARGET_SHA="$(git rev-parse "$RESOLVE_REF")"
fi

echo "[deploy] Target SHA: ${TARGET_SHA}"

echo "[deploy] 2/7 Verifying target SHA ${TARGET_SHA} inside isolated staging worktree..."
STAGE_WORKTREE="$(mktemp -d "${TMPDIR:-/tmp}/swiadek-stage-wt.XXXXXX")"
git worktree add --detach "$STAGE_WORKTREE" "$TARGET_SHA" >/dev/null
(
  cd "$STAGE_WORKTREE"
  SWIADEK_IN_DEPLOY_PREFLIGHT=1 node scripts/check-harness.mjs
  SWIADEK_IN_DEPLOY_PREFLIGHT=1 npm test
)
git worktree remove --force "$STAGE_WORKTREE" >/dev/null
STAGE_WORKTREE=""

if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "[deploy] --dry-run enabled; target SHA ${TARGET_SHA} passed isolated staging preflight with zero production mutations."
  exit 0
fi

echo "[deploy] 3/7 Backing up & verifying live CMS articles data..."
if has_direct_cms_access; then
  if [[ -f "$CMS_DATA_FILE" ]]; then
    "$NODE_BIN" "${REPO_DIR}/scripts/backup-articles.mjs" --source "$CMS_DATA_FILE" --backup-dir "$BACKUP_DIR"
  elif [[ -f "$LEGACY_DATA_FILE" ]]; then
    "$NODE_BIN" "${REPO_DIR}/scripts/backup-articles.mjs" --source "$LEGACY_DATA_FILE" --backup-dir "$BACKUP_DIR" --migrate-to "$CMS_DATA_FILE"
  fi
else
  # Same-session transition after `usermod -aG swiadek-cms` + `chown swiadek-cms:swiadek-cms`:
  # current shell lacks updated supplementary groups, so invoke backup-articles.mjs as CMS user.
  if run_as_cms test -f "$CMS_DATA_FILE"; then
    run_as_cms "$NODE_BIN" "${REPO_DIR}/scripts/backup-articles.mjs" --source "$CMS_DATA_FILE" --backup-dir "$BACKUP_DIR"
  elif [[ -f "$LEGACY_DATA_FILE" ]]; then
    if [[ ! -d "$CMS_DATA_DIR" ]]; then
      run_priv mkdir -p "$CMS_DATA_DIR" "$BACKUP_DIR"
      if id -u "$CMS_SVC_USER" >/dev/null 2>&1; then
        run_priv chown "${CMS_SVC_USER}:${CMS_SVC_USER}" "$CMS_DATA_DIR" "$BACKUP_DIR"
      fi
    fi
    run_as_cms "$NODE_BIN" "${REPO_DIR}/scripts/backup-articles.mjs" --source "$LEGACY_DATA_FILE" --backup-dir "$BACKUP_DIR" --migrate-to "$CMS_DATA_FILE"
  fi
fi

MUTATION_STARTED=1

echo "[deploy] 4/7 Advancing working copy via fast-forward to ${TARGET_SHA}..."
if [[ "$TARGET_SHA" != "$PREVIOUS_SHA" ]]; then
  if ! git merge --ff-only "$TARGET_SHA"; then
    auto_rollback "git merge --ff-only ${TARGET_SHA} failed"
    exit 1
  fi
fi

DEPLOYED_SHA="$(git rev-parse HEAD)"
SHORT_SHA="$(git rev-parse --short=12 HEAD)"
DEPLOYED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
NODE_VER="$(node -v)"

echo "[deploy] 5/7 Writing html/deploy-manifest.json (SHA: ${SHORT_SHA})..."
mkdir -p "${REPO_DIR}/html"
cat > "$MANIFEST_FILE" <<EOF
{
  "service": "swiadek-dziejow.pl",
  "git_sha": "${DEPLOYED_SHA}",
  "short_sha": "${SHORT_SHA}",
  "previous_sha": "${PREVIOUS_SHA}",
  "deployed_at": "${DEPLOYED_AT}",
  "node": "${NODE_VER}"
}
EOF
chmod 0644 "$MANIFEST_FILE"

if [[ "$WITH_SYSTEM" -eq 1 ]]; then
  echo "[deploy] 6/7 Staging backups and updating systemd, ops scripts & Nginx configuration..."
  STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
  SNAP_DIR="${NGINX_BACKUP_DIR}/${STAMP}"
  run_priv mkdir -p "$NGINX_SNIPPETS_DIR" "$NGINX_SITES_DIR" "$SYSTEMD_DIR" "$SBIN_DIR" \
    "${SNAP_DIR}/sites" "${SNAP_DIR}/snippets" "${SNAP_DIR}/systemd" "${SNAP_DIR}/sbin"

  for site_name in swiadek-dziejow.pl atlas.swiadek-dziejow.pl; do
    if [[ -f "${NGINX_SITES_DIR}/${site_name}" ]]; then
      run_priv cp -a "${NGINX_SITES_DIR}/${site_name}" "${SNAP_DIR}/sites/${site_name}"
      run_priv cp -a "${NGINX_SITES_DIR}/${site_name}" "${NGINX_BACKUP_DIR}/${site_name}.${STAMP}.bak"
    fi
  done
  for snip in "${NGINX_SNIPPETS_DIR}"/swiadek-*.conf; do
    [[ -f "$snip" ]] && run_priv cp -a "$snip" "${SNAP_DIR}/snippets/"
  done
  for unit in "${SYSTEMD_DIR}"/swiadek-*.service "${SYSTEMD_DIR}"/swiadek-*.timer; do
    [[ -f "$unit" ]] && run_priv cp -a "$unit" "${SNAP_DIR}/systemd/"
  done
  for ops_bin in "${SBIN_DIR}"/swiadek-*.sh; do
    [[ -f "$ops_bin" ]] && run_priv cp -a "$ops_bin" "${SNAP_DIR}/sbin/"
  done

  SYSTEM_BACKUP_STAMP="$STAMP"

  if [[ "${DEPLOY_SKIP_USERADD:-0}" -eq 0 ]]; then
    for svc_user in swiadek-cms swiadek-milionerzy swiadek-trebusz; do
      if ! id -u "$svc_user" >/dev/null 2>&1; then
        run_priv useradd --system --user-group --no-create-home --shell /usr/sbin/nologin "$svc_user"
      fi
      if id -u admin >/dev/null 2>&1 && getent group "$svc_user" >/dev/null 2>&1; then
        run_priv usermod -aG "$svc_user" admin
      fi
    done
    if [[ -d "$CMS_DATA_DIR" ]] && id -u swiadek-cms >/dev/null 2>&1; then
      run_priv chown -R "swiadek-cms:swiadek-cms" "$CMS_DATA_DIR"
    fi
    if [[ -d /var/www/swiadek-milionerzy-1923/persistent-data ]] && id -u swiadek-milionerzy >/dev/null 2>&1; then
      run_priv chown -R "swiadek-milionerzy:swiadek-milionerzy" /var/www/swiadek-milionerzy-1923/persistent-data
      run_priv find /var/www/swiadek-milionerzy-1923/persistent-data -type d -exec chmod 2770 {} +
      run_priv find /var/www/swiadek-milionerzy-1923/persistent-data -type f -exec chmod 0660 {} +
    fi
  fi

  # Enforce setgid 2770 on CMS directories and 0660 on CMS JSON/checksum files so dedicated
  # swiadek-cms service user and admin (member of swiadek-cms supplementary group) have full RW,
  # while services remain strictly isolated from each other and world permissions stay 000.
  if [[ -d "$CMS_DATA_DIR" ]]; then
    run_priv mkdir -p "$BACKUP_DIR"
    run_priv find "$CMS_DATA_DIR" -type d -exec chmod 2770 {} +
    run_priv find "$CMS_DATA_DIR" -type f -exec chmod 0660 {} +
  fi

  for snip in "${REPO_DIR}/deploy/nginx/snippets/"swiadek-*.conf; do
    [[ -f "$snip" ]] && run_priv install -m 0644 "$snip" "${NGINX_SNIPPETS_DIR}/$(basename "$snip")"
  done
  run_priv install -m 0644 "${REPO_DIR}/deploy/nginx/swiadek-dziejow.pl.conf" "${NGINX_SITES_DIR}/swiadek-dziejow.pl"
  run_priv install -m 0644 "${REPO_DIR}/deploy/nginx/atlas.swiadek-dziejow.pl.conf" "${NGINX_SITES_DIR}/atlas.swiadek-dziejow.pl"

  for unit in "${REPO_DIR}/deploy/systemd/"swiadek-*.service "${REPO_DIR}/deploy/systemd/"swiadek-*.timer; do
    [[ -f "$unit" ]] && run_priv install -m 0644 "$unit" "${SYSTEMD_DIR}/$(basename "$unit")"
  done

  if [[ -d "${REPO_DIR}/scripts/ops" ]]; then
    for ops_sh in "${REPO_DIR}/scripts/ops/"swiadek-*.sh; do
      [[ -f "$ops_sh" ]] && run_priv install -m 0750 "$ops_sh" "${SBIN_DIR}/$(basename "$ops_sh")"
    done
  fi

  if ! run_priv "$NGINX_CMD" -t; then
    auto_rollback "nginx -t validation failed"
    exit 1
  fi

  if ! (
    run_priv "$SYSTEMCTL_CMD" daemon-reload &&
    ( [[ ! -f "${SYSTEMD_DIR}/swiadek-backup.timer" ]] || run_priv "$SYSTEMCTL_CMD" enable --now swiadek-backup.timer ) &&
    ( [[ ! -f "${SYSTEMD_DIR}/swiadek-healthcheck.timer" ]] || run_priv "$SYSTEMCTL_CMD" enable --now swiadek-healthcheck.timer ) &&
    run_priv "$SYSTEMCTL_CMD" restart swiadek-dziejow-articles.service &&
    ( [[ ! -f /var/www/swiadek-milionerzy-1923/.next/standalone/server.js && "${DEPLOY_RESTART_SATELLITES:-0}" -eq 0 ]] || run_priv "$SYSTEMCTL_CMD" restart swiadek-milionerzy-1923.service ) &&
    ( [[ ! -f /var/www/swiadek-wielki-trebusz/.next/standalone/server.js && "${DEPLOY_RESTART_SATELLITES:-0}" -eq 0 ]] || run_priv "$SYSTEMCTL_CMD" restart swiadek-wielki-trebusz.service ) &&
    run_priv "$SYSTEMCTL_CMD" reload nginx
  ); then
    auto_rollback "systemd/nginx reload failed"
    exit 1
  fi
else
  echo "[deploy] 6/7 Restarting swiadek-dziejow-articles.service..."
  if ! run_priv "$SYSTEMCTL_CMD" restart swiadek-dziejow-articles.service; then
    auto_rollback "restarting swiadek-dziejow-articles.service failed"
    exit 1
  fi
fi

echo "[deploy] 7/7 Running post-deploy HTTP smoke test against ${BASE_URL}..."
if [[ -n "${DEPLOY_SMOKE_CMD:-}" ]]; then
  SMOKE_OK=0
  $DEPLOY_SMOKE_CMD --base-url "$BASE_URL" && SMOKE_OK=1 || SMOKE_OK=0
else
  SMOKE_OK=0
  node "${REPO_DIR}/scripts/smoke-test.mjs" --base-url "$BASE_URL" --check-upstreams --require-hsts && SMOKE_OK=1 || SMOKE_OK=0
fi

if [[ "$SMOKE_OK" -ne 1 ]]; then
  auto_rollback "Post-deploy HTTP smoke test failed against ${BASE_URL}"
  exit 1
fi

echo "[deploy] SUCCESS: Atomically deployed ${DEPLOYED_SHA} (previous: ${PREVIOUS_SHA})."
