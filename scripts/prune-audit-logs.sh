#!/usr/bin/env bash
# 清理过期审计日志：只保留最近 N 天，避免 AuditLog 无限增长。
# 用法：
#   bash scripts/prune-audit-logs.sh              # 正常清理
#   DRY_RUN=1 bash scripts/prune-audit-logs.sh    # 只统计不删除
set -euo pipefail

DB_NAME="${CARBON_DB_NAME:-carbonledger}"
RETENTION_DAYS="${AUDIT_RETENTION_DAYS:-90}"
DRY_RUN="${DRY_RUN:-0}"

if ! [[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]] || [ "$RETENTION_DAYS" -lt 1 ]; then
  echo "错误：AUDIT_RETENTION_DAYS 必须是正整数（当前：$RETENTION_DAYS）" >&2
  exit 1
fi

PSQL=(sudo -u postgres psql -d "$DB_NAME" -tAc)

cutoff="(now() AT TIME ZONE 'UTC') - interval '${RETENTION_DAYS} days'"
count_sql="SELECT count(*) FROM \"AuditLog\" WHERE \"createdAt\" < ${cutoff};"
delete_sql="DELETE FROM \"AuditLog\" WHERE \"createdAt\" < ${cutoff};"

outdated="$("${PSQL[@]}" "$count_sql")"
outdated="${outdated//[[:space:]]/}"
total="$("${PSQL[@]}" 'SELECT count(*) FROM "AuditLog";')"
total="${total//[[:space:]]/}"

echo "审计日志：共 ${total} 条，超过 ${RETENTION_DAYS} 天的 ${outdated} 条"

if [ "$DRY_RUN" = "1" ]; then
  echo "DRY_RUN=1，未执行删除"
  exit 0
fi

if [ "$outdated" = "0" ]; then
  echo "skip=nothing-to-prune"
  exit 0
fi

"${PSQL[@]}" "$delete_sql" >/dev/null
remaining="$("${PSQL[@]}" 'SELECT count(*) FROM "AuditLog";')"
remaining="${remaining//[[:space:]]/}"
echo "已删除 ${outdated} 条，剩余 ${remaining} 条"