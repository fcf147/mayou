#!/usr/bin/env bash
# 构建「单一可执行文件」。
#
# 产物：dist/codebuddy.exe —— 前端（React + client.js + HTML）全部内嵌，
# 不需要外部 web/ 目录。opencode CLI 通过一个极小的 .codebuddy-opencode.json 指定。
#
# 用法：./scripts/build.sh
set -e
cd "$(dirname "$0")/.."

BUN="${BUN:-/d/Desktop/self_codebuddy/.tools/node_modules/.pnpm/bun@1.4.4/node_modules/bun/bin/bun.exe}"

echo "[1/3] 生成 React 浏览器 bundle"
"$BUN" run scripts/build-react.mjs

echo "[2/3] 编译单一 exe（内嵌前端资源）"
mkdir -p dist
"$BUN" build src/index.js --compile --outfile dist/codebuddy.exe

echo "[3/3] 完成"
ls -lh dist/codebuddy.exe
echo ""
echo "运行："
echo "  dist/codebuddy.exe --root <工作区>"
echo ""
echo "首次使用需在 exe 旁放 .codebuddy-opencode.json："
echo '  {"bin":"bash","prefixArgs":["<opencode CLI 绝对路径>"]}'
