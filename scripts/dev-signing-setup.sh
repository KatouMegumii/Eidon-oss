#!/usr/bin/env bash
# macOS 开发者用（可选，只需跑一次）：在登录钥匙串里建一个本机自签名的代码签名身份「Eidon Local Dev」。
#
# 为什么：开发版默认是 ad-hoc 签名，签名身份 = 这次编译的哈希；每编译一次哈希就变，
# 钥匙串里的「始终允许」随之失效，读主密钥时就会再弹一次授权框。用一个固定的身份签名后，
# 「始终允许」点一次就一直有效。签名由 `scripts/dev-sign-run.sh`（cargo runner）在每次运行前自动做。
#
# 只在本机生效：证书不出这台电脑，也不能用来发布（发布要 Apple Developer ID）。
# 过程中 macOS 会弹一次框，确认「信任这张证书用于代码签名」（要输登录密码）。
# 撤销：钥匙串访问 → 登录 → 我的证书 → 删除「Eidon Local Dev」。
set -euo pipefail

NAME="${EIDON_DEV_SIGNING_IDENTITY:-Eidon Local Dev}"
KEYCHAIN="$HOME/Library/Keychains/login.keychain-db"

if [[ "$(uname)" != "Darwin" ]]; then
  echo "只在 macOS 上需要。" >&2
  exit 0
fi
if security find-identity -v -p codesigning | grep -q "\"$NAME\""; then
  echo "「$NAME」已经在了，不用再建。"
  exit 0
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cat >"$tmp/cert.cnf" <<CNF
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = $NAME
[ext]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
CNF

# 用系统自带的 /usr/bin/openssl（LibreSSL）：它导出的 .p12 钥匙串能直接导入。
/usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 3650 \
  -config "$tmp/cert.cnf" -keyout "$tmp/key.pem" -out "$tmp/cert.pem" 2>/dev/null
pass="$(/usr/bin/openssl rand -hex 16)"
/usr/bin/openssl pkcs12 -export -inkey "$tmp/key.pem" -in "$tmp/cert.pem" \
  -name "$NAME" -out "$tmp/identity.p12" -passout "pass:$pass"

# -T：只允许 codesign 用这把私钥，别的程序要用会被问。
security import "$tmp/identity.p12" -k "$KEYCHAIN" -P "$pass" -T /usr/bin/codesign >/dev/null
security add-trusted-cert -r trustRoot -p codeSign -k "$KEYCHAIN" "$tmp/cert.pem"

if security find-identity -v -p codesigning | grep -q "\"$NAME\""; then
  echo "好了：之后 cargo tauri dev 会自动用「$NAME」签名。第一次读钥匙串时点「始终允许」即可。"
else
  echo "证书导入了，但还没被系统当成可用的签名身份；到「钥匙串访问」里检查它的信任设置。" >&2
  exit 1
fi
