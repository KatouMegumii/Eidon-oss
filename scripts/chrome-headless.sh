#!/usr/bin/env bash
# 无头 Chrome 的**唯一**入口：以后凡是自己起无头 Chrome（量一个 CSS 值、截个图、debug 一个布局），
# 都用这个脚本，**不要**手敲 `Google Chrome --headless` 命令。
#
# 为什么非要有这么一个壳（2026-09-22 用户第二次报"你好像又开无头浏览器把我的什么密钥唤出来了"）：
# 无头 Chrome 用一个全新的 `--user-data-dir` 启动时，macOS 会去读登录钥匙串里的 "Chrome Safe Storage"
# （它给 profile 里的 cookie/密码加密用）。这个进程不是签名的 Chrome.app 上下文，于是**每次都弹钥匙串授权框**
# ——用户看到的就是"莫名其妙问我密钥"。`--use-mock-keychain` 用内存里的假钥匙串，不碰真的；
# `--password-store=basic` 再补一刀。
#
# 所以这两个参数**不能漏**，而这个脚本把它们写死。用法：
#   bash scripts/chrome-headless.sh <url 或 file:// 路径> [输出文件] [额外参数…]
#   例：bash scripts/chrome-headless.sh file:///tmp/x.html /tmp/x.out.html --virtual-time-budget=5000
#
# 默认 `--dump-dom`（把跑完的 dom 写出来）；要截图就自己加 `--screenshot=...`。
# 跑完会自己收掉这一份 profile（不留给下一个进程去覆盖输出文件）。
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "用法：bash scripts/chrome-headless.sh <url|file://…> [输出文件] [额外参数…]" >&2
  exit 2
fi

URL="$1"; shift
OUT=""
if [ $# -gt 0 ] && [ "${1#--}" = "$1" ]; then OUT="$1"; shift; fi
PROFILE=$(mktemp -d)

cleanup() {
  pkill -f "user-data-dir=$PROFILE" 2>/dev/null || true
  rm -rf "$PROFILE" 2>/dev/null || true
}
trap cleanup EXIT

ARGS=(
  --headless=new --disable-gpu --no-sandbox --no-first-run --disable-extensions
  # ↓↓ 这两行是"别弹钥匙串"的关键，删了就会去问用户密钥 ↓↓
  --use-mock-keychain --password-store=basic
  --allow-file-access-from-files
  --user-data-dir="$PROFILE"
  --window-size=1280,820
  --virtual-time-budget=180000
)

# ⚠️ 这里**必须后台起 + 轮询产物 + 自己收掉**，不能前台等它退出：
# 实测这个环境里无头 Chrome 把 dom/截图写出来之后**并不退出**（会一直挂着，前台等就是死等——
# 我自己踩过一次 120 s 超时）。
TIMEOUT=${CHROME_TIMEOUT:-60}
env HOME=/tmp "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  "${ARGS[@]}" "$@" --dump-dom "$URL" > "${OUT:-/tmp/chrome-headless.out.html}" 2>/dev/null &
START_AT=$(python3 -c 'import time; print(time.time())')
while :; do
  done_now=0
  if [ -n "$OUT" ]; then
    [ -s "$OUT" ] && grep -q '</html>' "$OUT" 2>/dev/null && done_now=1
  else
    # 没给输出文件 = 截图档：等 `--screenshot=` 那个文件出现且写完
    SHOT=$(printf '%s\n' "$@" | sed -n 's/^--screenshot=\(.*\)$/\1/p' | head -1)
    if [ -n "$SHOT" ] && [ -s "$SHOT" ]; then done_now=1; fi
    [ -z "$SHOT" ] && done_now=1   # 既没输出文件也没截图：没什么可等的，直接收
  fi
  [ "$done_now" = "1" ] && break
  NOW=$(python3 -c 'import time; print(time.time())')
  if python3 -c "import sys; sys.exit(0 if float('$NOW') - float('$START_AT') > $TIMEOUT else 1)"; then
    echo "无头 Chrome 没在 ${TIMEOUT}s 内写出产物（超时就当失败，别当成"跑完了"）" >&2
    break
  fi
  sleep 0.2
done
python3 -c "import time; print('无头 Chrome 用时 %.1f s' % (time.time() - float('$START_AT')))"
[ -n "$OUT" ] && echo "dom 写到 $OUT"
