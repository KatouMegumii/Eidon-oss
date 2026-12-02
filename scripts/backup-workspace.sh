#!/usr/bin/env bash
#
# 备份一个 Eidon 工作区（2026-11-17，Step 03）。
#
#   ./scripts/backup-workspace.sh [工作区目录] [备份目标目录]
#
# 默认备份 `~/Eidon` 到 `~/Eidon-backups/<时间戳>/`。
#
# 三条口径（与 docs/ENGINEERING.md §8.2 一致）：
#   1. **库必须走 SQLite 的在线备份**（`.backup`）。WAL 模式直接 `cp` 主库会漏掉
#      `-wal` 里已提交的页，得到一份旧快照（2026-10-29 演练实测）。
#   2. 产物（projects / datasets / sql / sessions / attachments）整目录拷；
#      备份期间尽量让应用空闲（画布正在保存时会有文件在变）。
#   3. 应用级数据（`app.db` / `config.json` / `secrets.dat`）**不在**这个脚本里：
#      它们跨工作区，且 `secrets.dat` 不该随手拷。换机 / 全量恢复按 docs/ENGINEERING.md §8.2 的
#      命令一起处理。
#
# 脚本只读源工作区；目标目录必须不存在或为空，绝不覆盖已有备份。

set -euo pipefail

WS="${1:-$HOME/Eidon}"
STAMP="$(date +%Y%m%d-%H%M%S)"
DST="${2:-$HOME/Eidon-backups/$STAMP}"

die() {
  printf '备份失败：%s\n' "$*" >&2
  exit 1
}

[[ -d "$WS" ]] || die "工作区目录不存在：$WS"
[[ -f "$WS/eidon.workspace.json" ]] || die "$WS 不是 Eidon 工作区（缺少 eidon.workspace.json）"
[[ -f "$WS/.eidon/workspace.db" ]] || die "$WS 缺少 .eidon/workspace.db"
command -v sqlite3 >/dev/null 2>&1 || die "找不到 sqlite3（macOS 自带；Linux 请先安装）"

if [[ -e "$DST" ]] && [[ -n "$(ls -A "$DST" 2>/dev/null || true)" ]]; then
  die "目标目录非空，拒绝覆盖：$DST"
fi
mkdir -p "$DST"

printf '工作区：%s\n目标：  %s\n' "$WS" "$DST"

# 1) 元数据库：在线备份会包含 WAL 里已提交的内容。
sqlite3 "file:$WS/.eidon/workspace.db?mode=ro" ".backup '$DST/workspace.db'"
cp "$WS/eidon.workspace.json" "$DST/"

# 2) 产物目录：整目录拷（版本目录只读，拷完即可）。
for dir in projects datasets sessions attachments sql; do
  if [[ -d "$WS/$dir" ]]; then
    cp -R "$WS/$dir" "$DST/"
  fi
done

# 3) 自检：库完整 + 关键计数 + parquet 头尾 magic。
CHECK="$(sqlite3 "$DST/workspace.db" 'PRAGMA integrity_check;')"
[[ "$CHECK" == "ok" ]] || die "备份库 integrity_check = $CHECK"

COUNTS="$(sqlite3 "$DST/workspace.db" "
  SELECT (SELECT COUNT(*) FROM projects) || ' projects / ' ||
         (SELECT COUNT(*) FROM datasets) || ' datasets / ' ||
         (SELECT COUNT(*) FROM dataset_versions) || ' versions / ' ||
         (SELECT COUNT(*) FROM page_index) || ' pages(index);'")"

BAD_PARQUET=0
while IFS= read -r -d '' f; do
  if [[ "$(head -c 4 "$f")" != "PAR1" ]] || [[ "$(tail -c 4 "$f")" != "PAR1" ]]; then
    printf '坏 parquet：%s\n' "$f" >&2
    BAD_PARQUET=$((BAD_PARQUET + 1))
  fi
done < <(find "$DST/datasets" -name '*.parquet' -print0 2>/dev/null || true)
[[ "$BAD_PARQUET" -eq 0 ]] || die "$BAD_PARQUET 个 parquet 头尾不是 PAR1"

printf '完成。\n  %s\n  %s\n' "$COUNTS" "$(du -sh "$DST" | awk '{print $1}')"
printf '恢复：按 docs/ENGINEERING.md §8.2（先把当前工作区挪开，再铺回；先退出应用）。\n'
