#!/usr/bin/env bash
set -Eeuo pipefail

# PostgreSQL 备份（默认明文 gzip，可选 GPG 加密）+ 内容去重 + 保留最近 N 份。
# 若数据库内容与上次备份完全相同，则跳过，避免产生重复备份。
# 需要强制备份时设置 FORCE=1。
: "${DATABASE_URL:?DATABASE_URL is required}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/carbon-ledger}"
KEEP_COUNT="${KEEP_COUNT:-4}"
GPG_PUBLIC_KEY_FILE="${GPG_PUBLIC_KEY_FILE:-}"
FORCE="${FORCE:-0}"
# 默认不加密，直接产出可 pg_restore 的 .dump.gz；需要静态加密时设置 BACKUP_ENCRYPT=1
BACKUP_ENCRYPT="${BACKUP_ENCRYPT:-0}"
# 备份文件交给该用户读取（默认 ubuntu），便于运维直接取用，无需 sudo
BACKUP_OWNER="${BACKUP_OWNER:-ubuntu}"
BACKUP_GROUP="${BACKUP_GROUP:-ubuntu}"
FINGERPRINT_FILE="$BACKUP_DIR/.last-content-fingerprint"
mkdir -p "$BACKUP_DIR"
umask 077

# Prisma 会在连接串后附加 Postgres 专属参数，pg_dump 不接受，这里去掉。
PG_URL="${DATABASE_URL%%\?*}"

if [[ "$BACKUP_ENCRYPT" == "1" ]]; then
  : "${BACKUP_GPG_RECIPIENT:?设置 BACKUP_ENCRYPT=1 时必须提供 BACKUP_GPG_RECIPIENT}"
  if [[ -n "$GPG_PUBLIC_KEY_FILE" ]]; then
    if [[ ! -r "$GPG_PUBLIC_KEY_FILE" ]]; then
      echo "BACKUP_GPG_PUBLIC_KEY_FILE is not readable: $GPG_PUBLIC_KEY_FILE" >&2
      exit 1
    fi
    gpg --batch --import "$GPG_PUBLIC_KEY_FILE" >/dev/null 2>&1
  fi
  extension='dump.gz.gpg'
else
  extension='dump.gz'
fi

# 内容指纹：每张表的行数与最大 id。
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

count_backups() {
  find "$BACKUP_DIR" -maxdepth 1 -type f -name "carbonledger-*.$extension" | wc -l | tr -d ' '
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

existing="$(count_backups)"

# 只有在“同格式备份已存在且内容指纹一致”时才跳过，避免因切换加密/非加密而漏备份。
if [[ "$FORCE" != "1" && -n "$previous" && "$fingerprint" == "$previous" && "$existing" -gt 0 ]]; then
  printf 'skip=数据库内容与上次备份一致（fingerprint=%s），不生成重复备份；需要强制备份请设置 FORCE=1\n' "${fingerprint:0:12}"
  exit 0
fi

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
out="$BACKUP_DIR/carbonledger-$stamp.$extension"
tmp="$out.partial"
trap 'rm -f -- "$tmp"' EXIT

if [[ "$BACKUP_ENCRYPT" == "1" ]]; then
  pg_dump "$PG_URL" --format=custom | gzip --no-name \
    | gpg --batch --yes --trust-model always --recipient "$BACKUP_GPG_RECIPIENT" --encrypt > "$tmp"
else
  pg_dump "$PG_URL" --format=custom | gzip --no-name > "$tmp"
fi

if [[ ! -s "$tmp" ]]; then
  echo "Backup produced no data; aborting." >&2
  exit 1
fi
mv -- "$tmp" "$out"
# 备份文件给运维账号只读，目录仍只允许 root 写入
if [[ "$(id -u)" == "0" ]] && id "$BACKUP_OWNER" >/dev/null 2>&1; then
  chown "$BACKUP_OWNER:$BACKUP_GROUP" "$out" 2>/dev/null || true
fi
chmod 640 "$out" 2>/dev/null || true
printf '%s\n' "$fingerprint" > "$FINGERPRINT_FILE"

# 只保留最近 KEEP_COUNT 份（加密与非加密一起计数）；文件名按时间排序。
mapfile -t old < <(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'carbonledger-*.dump.gz*' -printf '%T@ %p\n' | sort -nr | tail -n +$((KEEP_COUNT + 1)) | cut -d' ' -f2-)
for file in "${old[@]}"; do
  rm -f -- "$file"
done

printf 'backup=%s encrypted=%s fingerprint=%s retained=%s\n' "$out" "$BACKUP_ENCRYPT" "${fingerprint:0:12}" "$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'carbonledger-*.dump.gz*' | wc -l | tr -d ' ')"