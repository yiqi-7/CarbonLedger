#!/usr/bin/env bash
# 清理过期数据：
#   1) AuditLog：只保留最近 N 天（默认 90，AUDIT_RETENTION_DAYS）
#   2) ReportSnapshot：每个项目只保留最近 K 次导出（默认 50，REPORT_SNAPSHOT_KEEP）
# 用法：
#   bash scripts/prune-data.sh              # 正常清理
#   DRY_RUN=1 bash scripts/prune-data.sh    # 只统计不删除
set -euo pipefail

DB_NAME="${CARBON_DB_NAME:-carbonledger}"
RETENTION_DAYS="${AUDIT_RETENTION_DAYS:-90}"
SNAPSHOT_KEEP="${REPORT_SNAPSHOT_KEEP:-50}"
DRY_RUN="${DRY_RUN:-0}"

if ! [[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]] || [ "$RETENTION_DAYS" -lt 1 ]; then
  echo "错误：AUDIT_RETENTION_DAYS 必须是正整数（当前：$RETENTION_DAYS）" >&2
  exit 1
fi
if ! [[ "$SNAPSHOT_KEEP" =~ ^[0-9]+$ ]] || [ "$SNAPSHOT_KEEP" -lt 1 ]; then
  echo "错误：REPORT_SNAPSHOT_KEEP 必须是正整数（当前：$SNAPSHOT_KEEP）" >&2
  exit 1
fi

q() { sudo -u postgres psql -d "$DB_NAME" -tAc "$1"; }
num() { echo "${1//[[:space:]]/}"; }

# createdAt 是 timestamp without time zone，Prisma 写入的是 UTC 值；
# 与 now()（timestamptz）比较会被按会话时区解释，这里显式换算成 UTC 再比。
cutoff="(now() AT TIME ZONE 'UTC') - interval '${RETENTION_DAYS} days'"

echo "== 审计日志 =="
audit_total=$(num "$(q 'SELECT count(*) FROM "AuditLog";')")
audit_outdated=$(num "$(q "SELECT count(*) FROM \"AuditLog\" WHERE \"createdAt\" < ${cutoff};")")
echo "共 ${audit_total} 条，超过 ${RETENTION_DAYS} 天的 ${audit_outdated} 条"

echo "== 报告快照 =="
snapshot_total=$(num "$(q 'SELECT count(*) FROM "ReportSnapshot";')")
# 每个项目按 createdAt/id 排序，超出保留数量的即为待清理
snapshot_outdated=$(num "$(q "
  SELECT count(*) FROM (
    SELECT id, row_number() OVER (PARTITION BY \"projectId\" ORDER BY \"createdAt\" DESC, id DESC) AS rn
    FROM \"ReportSnapshot\"
  ) ranked WHERE rn > ${SNAPSHOT_KEEP};
")")
echo "共 ${snapshot_total} 条，超过每项目 ${SNAPSHOT_KEEP} 次的 ${snapshot_outdated} 条"

if [ "$DRY_RUN" = "1" ]; then
  echo "DRY_RUN=1，未执行删除"
  exit 0
fi

if [ "$audit_outdated" = "0" ] && [ "$snapshot_outdated" = "0" ]; then
  echo "skip=nothing-to-prune"
  exit 0
fi

if [ "$audit_outdated" != "0" ]; then
  q "DELETE FROM \"AuditLog\" WHERE \"createdAt\" < ${cutoff};" >/dev/null
  echo "已删除审计日志 ${audit_outdated} 条"
fi

if [ "$snapshot_outdated" != "0" ]; then
  q "
    DELETE FROM \"ReportSnapshot\" WHERE id IN (
      SELECT id FROM (
        SELECT id, row_number() OVER (PARTITION BY \"projectId\" ORDER BY \"createdAt\" DESC, id DESC) AS rn
        FROM \"ReportSnapshot\"
      ) ranked WHERE rn > ${SNAPSHOT_KEEP}
    );
  " >/dev/null
  echo "已删除报告快照 ${snapshot_outdated} 条"
fi

echo "剩余：审计日志 $(num "$(q 'SELECT count(*) FROM "AuditLog";')") 条，报告快照 $(num "$(q 'SELECT count(*) FROM "ReportSnapshot";')") 条"