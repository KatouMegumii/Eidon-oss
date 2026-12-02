#!/usr/bin/env bash
# cargo runner（只在 macOS 生效，见 src-tauri/.cargo/config.toml）。
#
# 运行应用本体之前，用本机固定的签名身份重新签一次（身份由 scripts/dev-signing-setup.sh 建），
# 钥匙串的「始终允许」就不会每次编译都失效。没建过身份 = 什么都不做，照常运行。
# 测试可执行文件不签（它们不碰真的钥匙串）。
set -euo pipefail

bin="$1"
shift
identity="${EIDON_DEV_SIGNING_IDENTITY:-Eidon Local Dev}"

if [[ "$(basename "$bin")" == "eidon" ]] &&
  security find-identity -v -p codesigning 2>/dev/null | grep -q "\"$identity\""; then
  codesign --force --sign "$identity" --identifier com.eidon.app "$bin" >/dev/null 2>&1 ||
    echo "dev-sign-run: 签名失败，按 ad-hoc 版本运行" >&2
fi

exec "$bin" "$@"
