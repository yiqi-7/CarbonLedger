#!/usr/bin/env bash
set -Eeuo pipefail

# 加密备份（GPG 静态加密）+ 内容去重 + 保留最近 N 份。
# 若数据库内容与上次备份完全相同，则跳过，避免产生重复备份。
# 需要强制备份时设置 FORCE=1。
: "${DATABASE_URL:?DATABASE_URL is required}"
: "${BACKUP_GPG_RECIPIENT:?BACKUP_GPG_RECIPIENT is required (GPG public-key fingerprint or email)}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/carbon-ledger}"
KEEP_COUNT="${KEEP_COUNT:-4}"
GPG_PUBLIC_KEY_FILE="${GPG_PUBLIC_KEY_FILE:-}"
FORCE="${FORCE:-0}"
FINGERPRINT_FILE="$BACKUP_DIR/.last-content-fingerprint"
mkdir -p "$BACKUP_DIR"
umask 077

# Prisma 会在连接串后附加 Postgres 专属参数，pg_dump 不接受，这里去掉。
PG_URL="${DATABASE_URL%%\?*}"

if [[ -n "$GPG_PUBLIC_KEY_FILE" ]]; then
  if [[ ! -r "$GPG_PUBLIC_KEY_FILE" ]]; then
    echo "BACKUP_GPG_PUBLIC_KEY_FILE is not readable: $GPG_PUBLIC_KEY_FILE" >&2
    exit 1
  fi
  gpg --batch --import "$GPG_PUBLIC_KEY_FILE" >/dev/null 2>&1
fi

# 内容指纹：库名 + 每张表的行数与最大 id。
# 行数变化（增删）或新行（id 增大）都会改变指纹；pg_dump 自带时间戳，不能用 dump 字节比较。
content_fingerprint() {
  local tables table row counts
  tables="$(psql "$PG_URL" --no-psqlrc -Atc "select tablename from pg_tables where schemaname='public' order by 1")"
  for table in $tables; do
    row="$(psql "$PG_URL" --no-psqlrc -Atc "select count(*) || ':' || coalesce(max(id)::text, '-') from \"$table\"" 2>/dev/null || echo '?:?')"
    counts+="$table|$row"$'\n'
  done
  printf '%s' "$counts" | sha256sum | cut -d' ' -f1
}

fingerprint="$(content_fingerprint)"
if [[ -z "$fingerprint" ]]; then
  echo "无法计算数据库内容指纹，为避免静默跳过备份，直接执行备份。" >&2
  fingerprint='unknown'
fi

previous=''
if [[ -s "$FINGERPRINT_FILE" ]]; then
  previous="$(cat "$FINGERPRINT_FILE")"
fi

existing="$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'carbonledger-*.dump.gz.gpg' | wc -l | tr -d ' ')"

if [[ "$FORCE" != "1" && -n "$previous" && "$fingerprint" == "$previous" && "$existing" -gt 0 ]]; then
  printf 'skip=数据库内容与上次备份一致（fingerprint=%s），不生成重复备份；需要强制备份请设置 FORCE=1\n' "${fingerprint:0:12}"
  exit 0
fi

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
out="$BACKUP_DIR/carbonledger-$stamp.dump.gz.gpg"
tmp="$out.partial"
trap 'rm -f -- "$tmp"' EXIT
pg_dump "$PG_URL" --format=custom | gzip --no-name | gpg --batch --yes --trust-model always --recipient "$BACKUP_GPG_RECIPIENT" --encrypt > "$tmp"

if [[ ! -s "$tmp" ]]; then
  echo "Backup produced no data; aborting." >&2
  exit 1
fi
mv -- "$tmp" "$out"
printf '%s\n' "$fingerprint" > "$FINGERPRINT_FILE"

# 只保留最近 KEEP_COUNT 份；文件名按时间排序。
mapfile -t old < <(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'carbonledger-*.dump.gz.gpg' -printf '%T@ %p\n' | sort -nr | tail -n +$((KEEP_COUNT + 1)) | cut -d' ' -f2-)
for file in "${old[@]}"; do
  rm -f -- "$file"
done

printf 'backup=%s fingerprint=%s retained=%s\n' "$out" "${fingerprint:0:12}" "$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'carbonledger-*.dump.gz.gpg' | wc -l | tr -d ' ')"