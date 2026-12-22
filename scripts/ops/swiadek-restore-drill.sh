#!/usr/bin/env bash
# Non-destructive Disaster Recovery (DR) restore drill for Świadek Dziejów.
# Pulls the latest encrypted snapshot from the offsite Git repository (or specified path),
# verifies SHA-256 integrity, decrypts via /etc/swiadek-backup.key inside an isolated
# clean-room temporary directory (mktemp -d), boots a temporary articles-cms
# instance against restored data, validates HTTP 200 + article count parity, and reports
# exact measured RTO and RPO without touching production state.

set -euo pipefail
umask 0077

OFFSITE_REPO_URL="${OFFSITE_REPO_URL:-https://github.com/RolePlayingTech/swiadek-dziejow-backups.git}"
BACKUP_KEY_FILE="${BACKUP_KEY_FILE:-/etc/swiadek-backup.key}"
DRILL_ROOT="${DRILL_ROOT:-}"
CMS_ENTRY="${CMS_ENTRY:-/var/www/swiadek-dziejow.pl/articles-cms/server.js}"
REPORT_OUT=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo-url) OFFSITE_REPO_URL="$2"; shift 2 ;;
    --key-file) BACKUP_KEY_FILE="$2"; shift 2 ;;
    --work-dir) DRILL_ROOT="$2"; shift 2 ;;
    --cms-entry) CMS_ENTRY="$2"; shift 2 ;;
    --report-out) REPORT_OUT="$2"; shift 2 ;;
    *) echo "[restore-drill] Unknown option: $1" >&2; exit 2 ;;
  esac
done

START_MS="$(date -u +%s%3N)"
NOW_EPOCH="$(date -u +%s)"

AUTO_TEMP=0
if [[ -z "$DRILL_ROOT" ]]; then
  DRILL_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/swiadek-restore-drill.XXXXXX")"
  AUTO_TEMP=1
else
  if [[ "$DRILL_ROOT" == "/" || "$DRILL_ROOT" == "/tmp" || "$DRILL_ROOT" == "/var/tmp" ]]; then
    echo "[restore-drill] ERROR: Refusing unsafe --work-dir: ${DRILL_ROOT}" >&2
    exit 2
  fi
  mkdir -p "$DRILL_ROOT"
fi
chmod 0700 "$DRILL_ROOT"

CMS_PID=""
cleanup() {
  if [[ -n "$CMS_PID" ]] && kill -0 "$CMS_PID" 2>/dev/null; then
    kill -TERM "$CMS_PID" 2>/dev/null || true
    wait "$CMS_PID" 2>/dev/null || true
  fi
  if [[ "$AUTO_TEMP" -eq 1 ]]; then
    rm -rf "$DRILL_ROOT"
  else
    rm -rf "${DRILL_ROOT}/extracted" "${DRILL_ROOT}/offsite-clone"
  fi
}
trap cleanup EXIT

export GH_CONFIG_DIR="${GH_CONFIG_DIR:-/home/admin/.config/gh}"
CLONE_DIR="${DRILL_ROOT}/offsite-clone"
rm -rf "$CLONE_DIR" "${DRILL_ROOT}/extracted"
git clone --depth 1 "$OFFSITE_REPO_URL" "$CLONE_DIR" >/dev/null 2>&1

META_JSON="${CLONE_DIR}/latest-offsite.json"
if [[ ! -f "$META_JSON" ]]; then
  echo "[restore-drill] ERROR: latest-offsite.json missing in offsite repository!" >&2
  exit 1
fi

ENC_REL="$(node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); process.stdout.write(String(m.encrypted_archive||""));' "$META_JSON")"
SNAP_EPOCH="$(node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); process.stdout.write(String(m.epoch||0));' "$META_JSON")"
EXPECTED_ARTICLES="$(node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); process.stdout.write(String(m.articles_count||0));' "$META_JSON")"

# Strictly validate ENC_REL against path traversal, absolute paths, and shell metacharacters
if [[ -z "$ENC_REL" || "$ENC_REL" == /* || "$ENC_REL" == *".."* || ! "$ENC_REL" =~ ^[A-Za-z0-9._/-]+$ ]]; then
  echo "[restore-drill] ERROR: Unsafe encrypted_archive path in latest-offsite.json: ${ENC_REL}" >&2
  exit 1
fi

CLONE_REAL="$(realpath "$CLONE_DIR")"
ENC_PATH="$(realpath -m "${CLONE_REAL}/${ENC_REL}")"
if [[ "$ENC_PATH" != "${CLONE_REAL}/"* || ! -f "$ENC_PATH" ]]; then
  echo "[restore-drill] ERROR: Resolved archive path escapes clone root or does not exist: ${ENC_REL}" >&2
  exit 1
fi

ENC_DIR="$(dirname "$ENC_PATH")"
ENC_BASE="$(basename "$ENC_PATH")"

(cd "$ENC_DIR" && sha256sum -c "${ENC_BASE}.sha256" >/dev/null)

mkdir -p "${DRILL_ROOT}/extracted"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 210000 \
  -pass "file:${BACKUP_KEY_FILE}" \
  -in "$ENC_PATH" | tar --no-same-owner -xzf - -C "${DRILL_ROOT}/extracted"

(cd "${DRILL_ROOT}/extracted" && sha256sum -c SHA256SUMS >/dev/null)

RESTORED_ARTICLES="${DRILL_ROOT}/extracted/data/var-lib-swiadek-dziejow-articles/articles.json"
if [[ ! -f "$RESTORED_ARTICLES" ]]; then
  echo "[restore-drill] ERROR: Restored articles.json not found!" >&2
  exit 1
fi

PORT="$(node -e 'const net=require("net"); const s=net.createServer(); s.listen(0,"127.0.0.1",()=>{process.stdout.write(String(s.address().port)); s.close();});')"

HOST=127.0.0.1 \
PORT="$PORT" \
ARTICLES_DATA_FILE="$RESTORED_ARTICLES" \
SITE_BASE_URL="http://127.0.0.1:${PORT}" \
MUMRO_CMS_SECRET="test-only-secret" \
node "$CMS_ENTRY" >/dev/null 2>&1 &
CMS_PID=$!

READY=0
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${PORT}/artykuly-historyczne/feed.json" -o "${DRILL_ROOT}/feed.json" 2>/dev/null; then
    READY=1
    break
  fi
  sleep 0.1
done

if [[ "$READY" -ne 1 ]]; then
  echo "[restore-drill] ERROR: Restored ephemeral CMS failed to respond on port ${PORT}" >&2
  exit 1
fi

HTTP_HUB="$(curl -sS -o /dev/null -w '%{http_code}' "http://127.0.0.1:${PORT}/artykuly-historyczne")"
FEED_COUNT="$(node -e 'const f=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); process.stdout.write(String((f.items||[]).length));' "${DRILL_ROOT}/feed.json")"
RESTORED_RAW_COUNT="$(node -e 'const a=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); process.stdout.write(String(a.length));' "$RESTORED_ARTICLES")"

if [[ "$HTTP_HUB" != "200" || "$RESTORED_RAW_COUNT" != "$EXPECTED_ARTICLES" ]]; then
  echo "[restore-drill] ERROR: Parity mismatch (HTTP=${HTTP_HUB}, restored=${RESTORED_RAW_COUNT}, expected=${EXPECTED_ARTICLES})" >&2
  exit 1
fi

END_MS="$(date -u +%s%3N)"
RTO_MS=$((END_MS - START_MS))
RTO_SEC="$(awk -v m="$RTO_MS" 'BEGIN { printf "%.3f", m / 1000 }')"
RPO_SEC=$((NOW_EPOCH - SNAP_EPOCH))

REPORT_JSON=$(cat <<EOF
{
  "ok": true,
  "offsite_source": "${OFFSITE_REPO_URL}",
  "encrypted_archive": "${ENC_REL}",
  "sha256_verified": true,
  "inner_checksums_verified": true,
  "restored_articles_total": ${RESTORED_RAW_COUNT},
  "published_feed_items": ${FEED_COUNT},
  "ephemeral_cms_http_status": ${HTTP_HUB},
  "rto_seconds": ${RTO_SEC},
  "rto_ms": ${RTO_MS},
  "rpo_seconds": ${RPO_SEC},
  "tested_at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
EOF
)

if [[ -n "$REPORT_OUT" ]]; then
  mkdir -p "$(dirname "$REPORT_OUT")"
  printf '%s\n' "$REPORT_JSON" > "$REPORT_OUT"
  chmod 0600 "$REPORT_OUT"
fi

printf '%s\n' "$REPORT_JSON"
