#!/usr/bin/env bash
# 5-minute HTTP/TTFB, TLS certificate expiry, systemd failed-unit, disk-capacity,
# and 3-2-1 backup freshness healthcheck + auto-heal for Świadek Dziejów.
# Supports optional ALERT_WEBHOOK_URL notifications with cooldown.

set -uo pipefail

LOG_FILE="${HEALTHCHECK_LOG_FILE:-/var/log/swiadek-healthcheck.log}"
BACKUP_STATUS_FILE="${BACKUP_STATUS_FILE:-/var/lib/swiadek-dziejow-articles/backups/last-backup-status.json}"
DISK_WARN_PCT="${DISK_WARN_PCT:-85}"
TLS_MIN_DAYS="${TLS_MIN_DAYS:-21}"
MAX_BACKUP_AGE_SEC="${MAX_BACKUP_AGE_SEC:-108000}"
ALERT_COOLDOWN_SEC="${ALERT_COOLDOWN_SEC:-1800}"
ALERT_STAMP_FILE="/run/swiadek-healthcheck.alert-stamp"

TS="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
NOW_EPOCH="$(date -u +%s)"

# Format: URL|SYSTEMD_SERVICE_OR_STATIC
ENDPOINTS=(
  "https://swiadek-dziejow.pl/|static"
  "https://swiadek-dziejow.pl/historia-polski/|static"
  "https://swiadek-dziejow.pl/artykuly-historyczne|swiadek-dziejow-articles.service"
  "https://swiadek-dziejow.pl/historia-technologii|static"
  "https://swiadek-dziejow.pl/milionerzy-1923|swiadek-milionerzy-1923.service"
  "https://swiadek-dziejow.pl/wielki-trebusz|swiadek-wielki-trebusz.service"
  "https://atlas.swiadek-dziejow.pl/|static"
)

TLS_DOMAINS=(
  "swiadek-dziejow.pl"
  "atlas.swiadek-dziejow.pl"
)

probe() {
  local url="$1"
  curl -sS -o /dev/null \
    --max-time 8 \
    --resolve "swiadek-dziejow.pl:443:127.0.0.1" \
    --resolve "atlas.swiadek-dziejow.pl:443:127.0.0.1" \
    -w "%{http_code} %{time_starttransfer}" \
    "$url" 2>/dev/null || echo "000 0.000000"
}

check_tls_days() {
  local domain="$1"
  local enddate
  enddate="$(timeout 8 openssl s_client -servername "$domain" -connect 127.0.0.1:443 </dev/null 2>/dev/null \
    | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2- || true)"
  if [[ -z "$enddate" ]]; then
    echo "-1"
    return
  fi
  local exp_epoch
  exp_epoch="$(date -u -d "$enddate" +%s 2>/dev/null || echo 0)"
  if [[ "$exp_epoch" -le 0 ]]; then
    echo "-1"
    return
  fi
  echo $(( (exp_epoch - NOW_EPOCH) / 86400 ))
}

overall_rc=0
summary_parts=()

for entry in "${ENDPOINTS[@]}"; do
  url="${entry%%|*}"
  svc="${entry##*|}"
  read -r code ttfb <<< "$(probe "$url")"
  ttfb_ms=$(awk -v t="$ttfb" 'BEGIN { printf "%.1f", t * 1000 }')

  if [[ "$code" == "200" ]]; then
    summary_parts+=("OK:${url}(200,${ttfb_ms}ms)")
  else
    if [[ "$svc" != "static" ]]; then
      logger -p daemon.err -t swiadek-healthcheck "Endpoint ${url} returned HTTP ${code} — restarting ${svc}"
      systemctl restart "$svc" 2>/dev/null || true
      sleep 3
      read -r code2 ttfb2 <<< "$(probe "$url")"
      ttfb2_ms=$(awk -v t="$ttfb2" 'BEGIN { printf "%.1f", t * 1000 }')
      if [[ "$code2" == "200" ]]; then
        summary_parts+=("RECOVERED:${url}(${code}->200,${ttfb2_ms}ms,restarted=${svc})")
      else
        summary_parts+=("FAIL:${url}(${code}->${code2},${ttfb2_ms}ms,service=${svc})")
        overall_rc=1
      fi
    else
      summary_parts+=("FAIL:${url}(${code},${ttfb_ms}ms)")
      overall_rc=1
    fi
  fi
done

# TLS certificate expiry check (>= TLS_MIN_DAYS remaining)
for domain in "${TLS_DOMAINS[@]}"; do
  tls_days="$(check_tls_days "$domain")"
  if [[ "$tls_days" -lt "$TLS_MIN_DAYS" ]]; then
    summary_parts+=("WARN_TLS:${domain}(${tls_days}d<${TLS_MIN_DAYS}d)")
    overall_rc=1
  else
    summary_parts+=("TLS:${domain}(${tls_days}d)")
  fi
done

# Systemd failed units check for swiadek-*.service (--plain avoids leading bullet glyph in col 1;
# exclude swiadek-healthcheck.service itself so it cannot latch onto its own prior failed run)
failed_units="$(systemctl list-units 'swiadek-*.service' --state=failed --plain --no-legend --no-pager 2>/dev/null \
  | awk '{print $1}' \
  | grep -v '^swiadek-healthcheck\.service$' \
  | paste -sd ',' - || true)"
if [[ -n "$failed_units" ]]; then
  summary_parts+=("WARN_FAILED_UNITS:${failed_units}")
  overall_rc=1
else
  summary_parts+=("UNITS:OK(failed=0)")
fi

# Disk capacity check on / and /mnt/HC_Volume_105684829
for mnt in / /mnt/HC_Volume_105684829; do
  if [[ -d "$mnt" ]]; then
    pct="$(df -P "$mnt" 2>/dev/null | awk 'NR==2 {gsub(/%/,"",$5); print $5}')"
    if [[ -n "$pct" ]]; then
      if [[ "$pct" -ge "$DISK_WARN_PCT" ]]; then
        summary_parts+=("WARN_DISK:${mnt}(${pct}%>=${DISK_WARN_PCT}%)")
        overall_rc=1
      else
        summary_parts+=("DISK:${mnt}(${pct}%)")
      fi
    fi
  fi
done

# 3-2-1 Backup freshness & offsite confirmation check
if [[ -f "$BACKUP_STATUS_FILE" ]]; then
  read -r b_epoch b_offsite <<< "$(node -e 'try{const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log((s.epoch||0)+" "+(s.offsite_ok===true?"true":"false"));}catch{console.log("0 false");}' "$BACKUP_STATUS_FILE")"
  b_age=$((NOW_EPOCH - b_epoch))
  if [[ "$b_age" -gt "$MAX_BACKUP_AGE_SEC" || "$b_offsite" != "true" ]]; then
    summary_parts+=("WARN_BACKUP:age=${b_age}s,offsite=${b_offsite}")
    overall_rc=1
  else
    summary_parts+=("BACKUP:OK(age=${b_age}s,offsite=true)")
  fi
fi

status_tag="HEALTHY"
[[ "$overall_rc" -ne 0 ]] && status_tag="DEGRADED"
line="${TS} [${status_tag}] ${summary_parts[*]}"
echo "$line" >> "$LOG_FILE"
chmod 0640 "$LOG_FILE" 2>/dev/null || true
chown root:admin "$LOG_FILE" 2>/dev/null || true

if [[ "$overall_rc" -ne 0 && -n "${ALERT_WEBHOOK_URL:-}" ]]; then
  last_alert=0
  [[ -f "$ALERT_STAMP_FILE" ]] && last_alert="$(cat "$ALERT_STAMP_FILE" 2>/dev/null || echo 0)"
  if [[ $((NOW_EPOCH - last_alert)) -ge "$ALERT_COOLDOWN_SEC" ]]; then
    payload="$(node -e 'console.log(JSON.stringify({text:process.argv[1],status:"DEGRADED",timestamp:process.argv[2]}))' "$line" "$TS")"
    if curl -fsS --max-time 6 -H "Content-Type: application/json" -d "$payload" "$ALERT_WEBHOOK_URL" >/dev/null 2>&1; then
      echo "$NOW_EPOCH" > "$ALERT_STAMP_FILE"
    fi
  fi
fi

exit "$overall_rc"
