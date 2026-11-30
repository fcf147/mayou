#!/usr/bin/env bash
# 构建 opencode 运行时（桌面版的 AI 后端）。
#
# 只产出一个文件：dist/opencode.exe
# 它会被 build-desktop.sh 复制进 resources/opencode.exe。
#
# 用法：./scripts/build.sh
#
# 注：早期的「双 exe 方案」已经废弃（那是 dist/codebuddy.exe + opencode.exe
# 两个文件各自双击的方案），现在统一由 Electron 桌面版承载，见 build-desktop.sh。
set -e
cd "$(dirname "$0")/.."

BUN="${BUN:-/d/Desktop/self_codebuddy/.tools/node_modules/.pnpm/bun@1.4.4/node_modules/bun/bin/bun.exe}"
OC_DIR="$(cd ../opencode-full/packages/cli && pwd)"

echo "[1/3] 生成 React 浏览器 bundle"
"$BUN" run scripts/build-react.mjs

echo "[2/3] 编译 opencode 运行时 exe"
mkdir -p dist
(
  cd "$OC_DIR"
  "$BUN" run script/build.ts --single --skip-install --skip-web-ui \
    --outdir=../../../codebuddy-standalone/dist/ocbuild
)
cp dist/ocbuild/cli-windows-x64/bin/opencode.exe dist/opencode.exe
rm -rf dist/ocbuild

echo "[3/3] 校验"
if [ -f dist/opencode.exe ]; then
  printf "  ✓ dist/opencode.exe (%s)\n" "$(du -h dist/opencode.exe | cut -f1)"
else
  echo "  ✗ 未生成 dist/opencode.exe"
  exit 1
fi

echo ""
echo "完成。下一步：./scripts/build-desktop.sh"
