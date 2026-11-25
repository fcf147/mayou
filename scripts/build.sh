#!/usr/bin/env bash
# 构建完整分发包：两个 exe，开箱即用、零配置。
#
#   dist/codebuddy.exe  —— IDE 前端（HTML/React/client.js）+ 本地服务 + 内嵌模型配置
#   dist/opencode.exe   —— opencode 运行时（ACP 后端）
#
# 把这两个文件一起拷到任何 Windows x64 机器，双击 codebuddy.exe 即可。
#
# 用法：./scripts/build.sh
set -e
cd "$(dirname "$0")/.."

BUN="${BUN:-/d/Desktop/self_codebuddy/.tools/node_modules/.pnpm/bun@1.4.4/node_modules/bun/bin/bun.exe}"
OC_DIR="$(cd ../opencode-full/packages/cli && pwd)"

echo "[1/4] 生成 React 浏览器 bundle"
"$BUN" run scripts/build-react.mjs

echo "[2/4] 编译主程序 exe（内嵌前端资源 + opencode 模型配置）"
mkdir -p dist
"$BUN" build src/index.js --compile --outfile dist/codebuddy.exe

echo "[3/4] 编译 opencode 运行时 exe"
(
  cd "$OC_DIR"
  "$BUN" run script/build.ts --single --skip-install --skip-web-ui \
    --outdir=../../../codebuddy-standalone/dist/ocbuild
)
cp dist/ocbuild/cli-windows-x64/bin/opencode.exe dist/opencode.exe
rm -rf dist/ocbuild

echo "[4/4] 完成"
ls -lh dist/*.exe
echo ""
echo "分发：把 dist/codebuddy.exe 与 dist/opencode.exe 放在一起即可。"
echo "运行：双击 codebuddy.exe（自动打开浏览器）"
echo "  codebuddy.exe --root <工作区> --port <端口> --headless"
