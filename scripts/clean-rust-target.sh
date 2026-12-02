#!/usr/bin/env bash
# Rust 构建产物瘦身（2026-11-20）。
#
# 为什么需要它：`duckdb` 是 `bundled` 编译（整套 C++ 源码在本地编），dev 产物里一份
# `liblibduckdb_sys-*.rlib` 就是 1.5G 量级、一份 `build/libduckdb-sys-*` 2.9G。
# 指纹一变（toolchain / feature / RUSTFLAGS / profile）cargo 就会**另建一套**，
# 旧的一套从不删 —— 本机曾因此涨到 66G，被 macOS 归进「系统数据」。
#
# 实测（2026-11-20，本机）：`Cargo.toml` 加上瘦身 profile + `cargo clean` + 一次全量重建后
# `target/` 从 **66G → 4.0G**（单份 duckdb 的 build 输出 2.9G → 66M、rlib 1.5G → 238M）。
#
# 用法：
#   bash scripts/clean-rust-target.sh            # 保守：只删增量缓存（零风险）
#   bash scripts/clean-rust-target.sh --sweep    # 再加一步 cargo sweep（需先装，见下）
#   bash scripts/clean-rust-target.sh --all      # 彻底：cargo clean（下次全量编，7–10 分钟）
#
# ⚠️ **这一档刻意不做"按 mtime 猜哪个副本是活的"**。2026-11-20 第一版就是这么写的，
#   结果把**当前正在用的** `build/libduckdb-sys-*` 当陈旧副本删了，下一轮白编 3.5 分钟。
#   判断"哪个指纹还有效"是 cargo 自己的知识（指纹文件 + dep-info），外部猜不准 ——
#   要清陈旧指纹就交给 `cargo sweep`（它读 cargo 的记录），或者干脆 `--all` 归零。
#
# 保守档做的事：删 `target/debug/incremental`（纯增量缓存，删了只让下次增量慢一点），
# 外加给 target/ 补 `.metadata_never_index`（Spotlight 别扫这 20 万个文件）。
# 三档都不动源码与 `Cargo.lock`。
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"
TARGET="$ROOT/src-tauri/target"

if [ ! -d "$TARGET" ]; then
  echo "没有 target/，不用清理。"
  exit 0
fi

# 编译中删 target 会把这次构建弄坏 —— 先确认没有 cargo / rustc 在跑。
if pgrep -q "cargo|rustc"; then
  echo "⚠️  有 cargo / rustc 正在运行，等它结束再来（或先 Ctrl+C）。" >&2
  exit 1
fi

before=$(du -sh "$TARGET" | cut -f1)

if [ "${1:-}" = "--all" ]; then
  echo "彻底清理（--all）：cargo clean"
  ( cd "$ROOT/src-tauri" && cargo clean )
  echo "target: $before → 已清空"
  echo "下次 cargo build 需要全量编译（duckdb 的 C++ 部分约 10 分钟）。"
  exit 0
fi

echo "① 删增量缓存：$TARGET/debug/incremental"
rm -rf "$TARGET/debug/incremental"

# `cargo sweep` 才是"按 cargo 自己的记录保留、其余删掉"的正解（要联网装一次）：
#   cargo install cargo-sweep
# 没装就**什么都不删** —— 见上面那条教训，外部猜“哪个副本是活的”一定会猜错。
if [ "${1:-}" = "--sweep" ]; then
  if command -v cargo-sweep >/dev/null 2>&1 || cargo sweep --version >/dev/null 2>&1; then
    echo "② cargo sweep -s（清掉不在当前指纹里的产物）"
    ( cd "$ROOT/src-tauri" && cargo sweep -s )
  else
    echo "② 没装 cargo-sweep，跳过陈旧指纹清理。装一次即可：" >&2
    echo "   cargo install cargo-sweep   # 然后 bash scripts/clean-rust-target.sh --sweep" >&2
    exit 1
  fi
fi

# ③ Spotlight / Time Machine：target 里 20–30 万个文件，被反复扫描本身就拖慢构建。
#    `.metadata_never_index` 是 Spotlight 认可的"别索引这个目录"，`cargo clean` 会把它删掉，
#    所以每次清理都补一遍（幂等，不占空间）。
touch "$TARGET/.metadata_never_index" 2>/dev/null || true

after=$(du -sh "$TARGET" | cut -f1)
echo "target: $before → $after"
