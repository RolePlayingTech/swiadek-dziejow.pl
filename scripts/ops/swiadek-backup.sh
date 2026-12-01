#!/usr/bin/env bash
# Daily verified 3-2-1 backup for Świadek Dziejów persistent data & IaC manifests.
#
# Copy #1 (Live): /var/lib/swiadek-dziejow-articles, /var/lib/swiadek-wielki-trebusz,
#                 /var/www/swiadek-milionerzy-1923/persistent-data, /var/www/swiadek-dziejow.pl/html/assets/articles
# Copy #2 (Local Volume): /mnt/HC_Volume_105684829/backups/daily/swiadek-daily-<TS>.tar.gz (+ .sha256)
# Copy #3 (True Offsite Encrypted): AES-256-CBC PBKDF2 encrypted .tar.gz.enc pushed to private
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
cp -a /etc/systemd/system/swiadek-* "$STAGE/config/systemd/" 2>/dev/null || true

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

    (
      cd "$OFFSITE_GIT_DIR"
      export GH_CONFIG_DIR="${GH_CONFIG_DIR:-/home/admin/.config/gh}"
      git add -A
      if ! git diff --cached --quiet; then
        git -c user.name="swiadek-backup" -c user.email="backup@swiadek-dziejow.pl" \
          commit -m "Encrypted daily snapshot ${TS} (articles=${ARTICLES_COUNT})" >/dev/null
        git push origin HEAD:main >/dev/null 2>&1
      fi
    ) && OFFSITE_OK="true"
  fi

  if [[ -n "${OFFSITE_RCLONE_TARGET:-}" ]]; then
    rclone copy "$ENC_ARCHIVE" "$OFFSITE_RCLONE_TARGET" && \
    rclone copy "$ENC_SHA_FILE" "$OFFSITE_RCLONE_TARGET" && \
    OFFSITE_OK="true"
  fi
fi

# Rotate local archives older than LOCAL_KEEP_DAYS only after verified creation
find "$DEST_DIR" -maxdepth 1 -type f -name 'swiadek-daily-*.tar.gz*' -mtime "+${LOCAL_KEEP_DAYS}" -delete

mkdir -p "$(dirname "$STATUS_FILE")"
cat > "${STATUS_FILE}.tmp" <<EOF
{
  "ok": true,
  "offsite_ok": ${OFFSITE_OK},
  "timestamp": "${TS}",
  "epoch": ${EPOCH},
  "archive": "${ARCHIVE}",
  "bytes": ${BYTES},
  "encrypted_sha256": "${ENC_SHA}",
  "articles_count": ${ARTICLES_COUNT}
}
EOF
mv "${STATUS_FILE}.tmp" "$STATUS_FILE"
chmod 0640 "$STATUS_FILE"
if getent group admin >/dev/null 2>&1; then
  chgrp admin "$STATUS_FILE" 2>/dev/null || true
fi

logger -t swiadek-backup "Verified backup created: ${ARCHIVE} (${BYTES} bytes, offsite_ok=${OFFSITE_OK})"
echo "[swiadek-backup] OK archive=${ARCHIVE} bytes=${BYTES} articles=${ARTICLES_COUNT} offsite_ok=${OFFSITE_OK}"
