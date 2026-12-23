#!/usr/bin/env bash
# Daily verified 3-2-1 backup for Świadek Dziejów persistent data & IaC manifests.
#
# Copy #1 (Live): /var/lib/swiadek-dziejow-articles, /var/lib/swiadek-wielki-trebusz,
#                 /var/www/swiadek-milionerzy-1923/persistent-data, /var/www/swiadek-dziejow.pl/html/assets/articles
# Copy #2 (Local Volume): /mnt/HC_Volume_105684829/backups/daily/swiadek-daily-<TS>.tar.gz (+ .sha256)
# Copy #3 (True Offsite Encrypted): AES-256-CBC PBKDF2 (210000 iter) encrypted .tar.gz.enc pushed to private
#                 offsite Git repository (RolePlayingTech/swiadek-dziejow-backups) + optional rclone remote.
#
# SECURITY INVARIANT: Never include /etc/*.env, /etc/swiadek-backup.key, or TLS private keys in archives!

set -euo pipefail
umask 0077

DEST_DIR="${BACKUP_DEST_DIR:-/mnt/HC_Volume_105684829/backups/daily}"
BACKUP_KEY_FILE="${BACKUP_KEY_FILE:-/etc/swiadek-backup.key}"
OFFSITE_GIT_DIR="${OFFSITE_GIT_DIR:-/var/lib/swiadek-offsite-backups}"
OFFSITE_KEEP="${OFFSITE_KEEP:-14}"
LOCAL_KEEP_DAYS="${LOCAL_KEEP_DAYS:-14}"
STATUS_FILE="${BACKUP_STATUS_FILE:-/var/lib/swiadek-dziejow-articles/backups/last-backup-status.json}"

redact_secrets() {
  sed -E 's|(https?://)[^:@/[:space:]]+:[^@/[:space:]]+@|\1[REDACTED]@|g; s|(https?://)[^@/[:space:]]+@|\1[REDACTED]@|g; s/gh[po]_[A-Za-z0-9_]+/[REDACTED]/g; s/github_pat_[A-Za-z0-9_]+/[REDACTED]/g'
}

TS="$(date -u +"%Y%m%dT%H%M%SZ")"
EPOCH="$(date -u +%s)"
BASE_NAME="swiadek-daily-${TS}.tar.gz"
ARCHIVE="${DEST_DIR}/${BASE_NAME}"
TMP_ARCHIVE="${ARCHIVE}.tmp"
SHA_FILE="${ARCHIVE}.sha256"
ENC_NAME="${BASE_NAME}.enc"
ENC_ARCHIVE="${DEST_DIR}/${ENC_NAME}"
ENC_SHA_FILE="${ENC_ARCHIVE}.sha256"

mkdir -p "$DEST_DIR"
chmod 0700 "$DEST_DIR"

STAGE="$(mktemp -d "${TMPDIR:-/tmp}/swiadek-backup-stage.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT

mkdir -p "$STAGE/data" "$STAGE/config" "$STAGE/assets"

ARTICLES_COUNT=0
if [[ -d /var/lib/swiadek-dziejow-articles ]]; then
  mkdir -p "$STAGE/data/var-lib-swiadek-dziejow-articles"
  if [[ -f /var/lib/swiadek-dziejow-articles/articles.json ]]; then
    cp -a /var/lib/swiadek-dziejow-articles/articles.json "$STAGE/data/var-lib-swiadek-dziejow-articles/articles.json"
    ARTICLES_COUNT="$(node -e 'const d=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); process.stdout.write(String(Array.isArray(d)?d.length:0));' /var/lib/swiadek-dziejow-articles/articles.json)"
  fi
  if [[ -f /var/lib/swiadek-dziejow-articles/analytics-rollup.json ]]; then
    cp -a /var/lib/swiadek-dziejow-articles/analytics-rollup.json "$STAGE/data/var-lib-swiadek-dziejow-articles/analytics-rollup.json"
  fi
fi

if [[ -d /var/www/swiadek-dziejow.pl/html/assets/articles ]]; then
  cp -a /var/www/swiadek-dziejow.pl/html/assets/articles "$STAGE/assets/articles"
fi

if [[ -f /var/www/swiadek-dziejow.pl/html/deploy-manifest.json ]]; then
  cp -a /var/www/swiadek-dziejow.pl/html/deploy-manifest.json "$STAGE/config/deploy-manifest.json"
fi

if [[ -d /var/lib/swiadek-wielki-trebusz ]]; then
  cp -a /var/lib/swiadek-wielki-trebusz "$STAGE/data/var-lib-swiadek-wielki-trebusz"
fi

if [[ -d /var/www/swiadek-milionerzy-1923/persistent-data ]]; then
  cp -a /var/www/swiadek-milionerzy-1923/persistent-data "$STAGE/data/milionerzy-persistent-data"
fi

mkdir -p "$STAGE/config/nginx-sites" "$STAGE/config/nginx-snippets" "$STAGE/config/systemd"
cp -a /etc/nginx/sites-available/swiadek-dziejow.pl "$STAGE/config/nginx-sites/" 2>/dev/null || true
cp -a /etc/nginx/sites-available/atlas.swiadek-dziejow.pl "$STAGE/config/nginx-sites/" 2>/dev/null || true
cp -a /etc/nginx/snippets/swiadek-*.conf "$STAGE/config/nginx-snippets/" 2>/dev/null || true
for unit_file in /etc/systemd/system/swiadek-*.service /etc/systemd/system/swiadek-*.timer; do
  [[ -f "$unit_file" ]] && cp -a "$unit_file" "$STAGE/config/systemd/" 2>/dev/null || true
done

PORTAL_SHA="unknown"
if [[ -d /var/www/swiadek-dziejow.pl/.git ]]; then
  PORTAL_SHA="$(git -C /var/www/swiadek-dziejow.pl rev-parse HEAD 2>/dev/null || echo unknown)"
fi

cat > "$STAGE/backup-manifest.json" <<EOF
{
  "timestamp": "${TS}",
  "epoch": ${EPOCH},
  "host": "$(hostname -f 2>/dev/null || hostname)",
  "portal_git_sha": "${PORTAL_SHA}",
  "articles_count": ${ARTICLES_COUNT},
  "contains_secrets": false
}
EOF

(cd "$STAGE" && find data config assets backup-manifest.json -type f -print0 | sort -z | xargs -0 sha256sum > "$STAGE/SHA256SUMS")

tar -czf "$TMP_ARCHIVE" -C "$STAGE" .
tar -tzf "$TMP_ARCHIVE" >/dev/null
mv "$TMP_ARCHIVE" "$ARCHIVE"
(cd "$DEST_DIR" && sha256sum "$BASE_NAME" > "$(basename "$SHA_FILE")" && sha256sum -c "$(basename "$SHA_FILE")" >/dev/null)
ln -sfn "$BASE_NAME" "${DEST_DIR}/latest.tar.gz"
chmod 0600 "$ARCHIVE" "$SHA_FILE"

OFFSITE_OK="false"
OFFSITE_ERROR=""
ENC_SHA=""
BYTES="$(stat -c%s "$ARCHIVE")"

if [[ -f "$BACKUP_KEY_FILE" ]]; then
  openssl enc -aes-256-cbc -pbkdf2 -iter 210000 -salt \
    -pass "file:${BACKUP_KEY_FILE}" \
    -in "$ARCHIVE" \
    -out "${ENC_ARCHIVE}.tmp"
  # Verify deterministic round-trip decryption before accepting or pushing offsite
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 210000 \
    -pass "file:${BACKUP_KEY_FILE}" \
    -in "${ENC_ARCHIVE}.tmp" | tar -tzf - >/dev/null
  mv "${ENC_ARCHIVE}.tmp" "$ENC_ARCHIVE"
  (cd "$DEST_DIR" && sha256sum "$ENC_NAME" > "$(basename "$ENC_SHA_FILE")" && sha256sum -c "$(basename "$ENC_SHA_FILE")" >/dev/null)
  chmod 0600 "$ENC_ARCHIVE" "$ENC_SHA_FILE"
  ENC_SHA="$(awk '{print $1}' "$ENC_SHA_FILE")"

  if [[ -d "${OFFSITE_GIT_DIR}/.git" ]]; then
    mkdir -p "${OFFSITE_GIT_DIR}/daily"
    cp -f "$ENC_ARCHIVE" "${OFFSITE_GIT_DIR}/daily/${ENC_NAME}"
    cp -f "$ENC_SHA_FILE" "${OFFSITE_GIT_DIR}/daily/${ENC_NAME}.sha256"
    ENC_BYTES="$(stat -c%s "$ENC_ARCHIVE")"
    cat > "${OFFSITE_GIT_DIR}/latest-offsite.json" <<EOF
{
  "timestamp": "${TS}",
  "epoch": ${EPOCH},
  "encrypted_archive": "daily/${ENC_NAME}",
  "encrypted_sha256": "${ENC_SHA}",
  "encrypted_bytes": ${ENC_BYTES},
  "articles_count": ${ARTICLES_COUNT},
  "portal_git_sha": "${PORTAL_SHA}",
  "cipher": "aes-256-cbc-pbkdf2-iter210000"
}
EOF
    # Retain only the newest OFFSITE_KEEP encrypted archives in the working tree
    mapfile -t old_encs < <(ls -1t "${OFFSITE_GIT_DIR}/daily/"swiadek-daily-*.tar.gz.enc 2>/dev/null | tail -n "+$((OFFSITE_KEEP + 1))" || true)
    for stale in "${old_encs[@]}"; do
      [[ -n "$stale" ]] && rm -f "$stale" "${stale}.sha256"
    done

    PUSH_LOG="${STAGE}/offsite-push.log"
    : >"$PUSH_LOG"
    if (
      cd "$OFFSITE_GIT_DIR" &&
      export GH_CONFIG_DIR="${GH_CONFIG_DIR:-/home/admin/.config/gh}" &&
      git add -A >>"$PUSH_LOG" 2>&1 &&
      {
        git diff --cached --quiet ||
        git -c user.name="swiadek-backup" -c user.email="backup@swiadek-dziejow.pl" \
          commit -m "Encrypted daily snapshot ${TS} (articles=${ARTICLES_COUNT})" >>"$PUSH_LOG" 2>&1
      } &&
      git push origin HEAD:main >>"$PUSH_LOG" 2>&1
    ); then
      OFFSITE_OK="true"
    else
      OFFSITE_OK="false"
      OFFSITE_ERROR="git_push_failed"
      PUSH_ERR_SUMMARY="$(tail -n 10 "$PUSH_LOG" 2>/dev/null | tr '\n' ' ' | redact_secrets | cut -c1-300)"
      logger -p daemon.err -t swiadek-backup "ERROR: Offsite git push failed for ${ENC_NAME}: ${PUSH_ERR_SUMMARY}"
      echo "[swiadek-backup] ERROR: Offsite git push failed: ${PUSH_ERR_SUMMARY}" >&2
    fi
  else
    OFFSITE_ERROR="offsite_git_dir_missing"
    logger -p daemon.err -t swiadek-backup "ERROR: Offsite git dir missing: ${OFFSITE_GIT_DIR}"
    echo "[swiadek-backup] ERROR: Offsite git dir missing: ${OFFSITE_GIT_DIR}" >&2
  fi

  if [[ -n "${OFFSITE_RCLONE_TARGET:-}" ]]; then
    RCLONE_LOG="${STAGE}/rclone.log"
    if rclone copy "$ENC_ARCHIVE" "$OFFSITE_RCLONE_TARGET" >"$RCLONE_LOG" 2>&1 && \
       rclone copy "$ENC_SHA_FILE" "$OFFSITE_RCLONE_TARGET" >>"$RCLONE_LOG" 2>&1; then
      OFFSITE_OK="true"
      OFFSITE_ERROR=""
    else
      RCLONE_ERR="$(tail -n 5 "$RCLONE_LOG" 2>/dev/null | tr '\n' ' ' | redact_secrets | cut -c1-240)"
      logger -p daemon.err -t swiadek-backup "ERROR: rclone offsite copy failed: ${RCLONE_ERR}"
      echo "[swiadek-backup] ERROR: rclone offsite copy failed: ${RCLONE_ERR}" >&2
      [[ -z "$OFFSITE_ERROR" ]] && OFFSITE_ERROR="rclone_copy_failed"
    fi
  fi
else
  OFFSITE_ERROR="backup_key_missing"
  logger -p daemon.err -t swiadek-backup "ERROR: Backup key file missing: ${BACKUP_KEY_FILE}"
  echo "[swiadek-backup] ERROR: Backup key file missing: ${BACKUP_KEY_FILE}" >&2
fi

# Rotate local archives older than LOCAL_KEEP_DAYS only after verified creation
find "$DEST_DIR" -maxdepth 1 -type f -name 'swiadek-daily-*.tar.gz*' -mtime "+${LOCAL_KEEP_DAYS}" -delete

mkdir -p "$(dirname "$STATUS_FILE")"
node -e '
const [ok, offsiteOk, ts, epoch, archive, bytes, encSha, articlesCount, offsiteErr] = process.argv.slice(1);
const payload = {
  ok: ok === "true",
  offsite_ok: offsiteOk === "true",
  timestamp: ts,
  epoch: Number(epoch),
  archive,
  bytes: Number(bytes),
  encrypted_sha256: encSha,
  articles_count: Number(articlesCount),
};
if (offsiteErr) payload.offsite_error = offsiteErr;
process.stdout.write(JSON.stringify(payload, null, 2) + "\n");
' "$OFFSITE_OK" "$OFFSITE_OK" "$TS" "$EPOCH" "$ARCHIVE" "$BYTES" "$ENC_SHA" "$ARTICLES_COUNT" "$OFFSITE_ERROR" > "${STATUS_FILE}.tmp"

mv "${STATUS_FILE}.tmp" "$STATUS_FILE"
chmod 0660 "$STATUS_FILE"
if getent group swiadek-cms >/dev/null 2>&1; then
  chgrp swiadek-cms "$STATUS_FILE" 2>/dev/null || true
elif getent group admin >/dev/null 2>&1; then
  chgrp admin "$STATUS_FILE" 2>/dev/null || true
fi

if [[ "$OFFSITE_OK" != "true" ]]; then
  logger -p daemon.err -t swiadek-backup "DEGRADED backup: local=${ARCHIVE} (${BYTES} bytes) OK, offsite_ok=false (${OFFSITE_ERROR})"
  echo "[swiadek-backup] DEGRADED archive=${ARCHIVE} bytes=${BYTES} articles=${ARTICLES_COUNT} offsite_ok=false error=${OFFSITE_ERROR}" >&2
  exit 1
fi

logger -t swiadek-backup "Verified backup created: ${ARCHIVE} (${BYTES} bytes, offsite_ok=true)"
echo "[swiadek-backup] OK archive=${ARCHIVE} bytes=${BYTES} articles=${ARTICLES_COUNT} offsite_ok=true"
