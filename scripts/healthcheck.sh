#!/usr/bin/env bash
# CarbonLedger 探活：检查 API readiness 与站点首页，异常时写入告警日志。
# 由 systemd timer 每 5 分钟调用一次（carbon-ledger-healthcheck.timer）。
set -u

BASE_URL="${BASE_URL:-http://127.0.0.1:3000}"
SITE_URL="${SITE_URL:-http://127.0.0.1/}"
ALERT_LOG="${ALERT_LOG:-/var/log/carbon-ledger-alert.log}"
STATE_DIR="${STATE_DIR:-/var/lib/carbon-ledger-healthcheck}"
# 可选：配置 ALERT_WEBHOOK_URL 后，失败与恢复都会推送一条 JSON
ALERT_WEBHOOK_URL="${ALERT_WEBHOOK_URL:-}"

notify_webhook() {
  local level="$1" message="$2"
  [[ -n "$ALERT_WEBHOOK_URL" ]] || return 0
  local payload
  payload=$(printf '{"source":"carbon-ledger","level":"%s","host":"%s","message":"%s","time":"%s"}' \
    "$level" "$(hostname)" "$(printf '%s' "$message" | sed 's/"/\\"/g')" "$(date -Is)")
  curl --silent --show-error --max-time 6 -X POST -H 'Content-Type: application/json' \
    --data "$payload" "$ALERT_WEBHOOK_URL" > /dev/null 2>&1 || true
}

mkdir -p "$STATE_DIR" 2>/dev/null || true
STATE_FILE="$STATE_DIR/consecutive-failures"

read_failures() {
  if [[ -s "$STATE_FILE" ]]; then cat "$STATE_FILE"; else echo 0; fi
}

write_failures() {
  printf '%s\n' "$1" > "$STATE_FILE" 2>/dev/null || true
}

check() {
  curl --fail --silent --show-error --max-time 8 "$1" > /dev/null 2>&1
}

problems=()

ready_body="$(curl --fail --silent --show-error --max-time 8 "$BASE_URL/api/health/ready" 2>/dev/null || true)"
if [[ -z "$ready_body" ]] || ! grep -q '"status"[[:space:]]*:[[:space:]]*"ok"' <<< "$ready_body"; then
  problems+=("readiness 未通过: ${ready_body:-取不到响应}")
fi

if ! check "$SITE_URL"; then
  problems+=("站点首页不可用: $SITE_URL")
fi

if systemctl is-active --quiet carbon-ledger 2>/dev/null; then :; else
  problems+=("服务状态异常: $(systemctl is-active carbon-ledger 2>/dev/null || echo unknown)")
fi

failures="$(read_failures)"

if [[ "${#problems[@]}" -eq 0 ]]; then
  if [[ "$failures" != "0" ]]; then
    printf '%s 恢复正常（此前连续失败 %s 次）\n' "$(date -Is)" "$failures" >> "$ALERT_LOG"
    notify_webhook recovery "carbon-ledger 已恢复正常（此前连续失败 ${failures} 次）"
  fi
  write_failures 0
  exit 0
fi

failures=$(( failures + 1 ))
write_failures "$failures"
failure_text="$(IFS='; '; echo "${problems[*]}")"
printf '%s 第 %s 次失败: %s\n' "$(date -Is)" "$failures" "$failure_text" >> "$ALERT_LOG"
notify_webhook failure "carbon-ledger 第 ${failures} 次检查失败：${failure_text}"
exit 1