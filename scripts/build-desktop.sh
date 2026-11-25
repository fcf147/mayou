#!/usr/bin/env bash
# 构建「真正的单二进制桌面端」：一个 exe，双击开原生 Electron 窗口。
#
# 产物：dist-desktop/CodeBuddy-IDE-0.1.0-portable.exe（约 175MB）
#   - 用 electron-builder 的 portable（NSIS）target
#   - 前端 + 主进程代码打进 app.asar
#   - opencode.exe 作为 extraResources 一起内嵌
#   - 双击自解压到临时目录并启动原生窗口，不安装、不写开始菜单
#
# 首次构建需要联网下载 Electron 与 NSIS/7zip 工具链（走 npmmirror，避免 GitHub 被墙）。
# 工具链会缓存到 ELECTRON_BUILDER_CACHE，之后可离线重建。
#
# 用法：./scripts/build-desktop.sh
set -e
cd "$(dirname "$0")/.."

BUN="${BUN:-/d/Desktop/self_codebuddy/.tools/node_modules/.pnpm/bun@1.4.4/node_modules/bun/bin/bun.exe}"

echo "[1/4] 重建主进程 CJS bundle（helpers.cjs；main.cjs 为手写的 CJS 入口）"
"$BUN" build src/helpers-entry.js --target=node --format=cjs --outfile=app/helpers.cjs

echo "[2/4] 同步前端到 app/web"
mkdir -p app/web
cp -r web/. app/web/

echo "[3/4] 准备 opencode.exe（先构建浏览器版拿到它）"
if [ ! -f dist/opencode.exe ]; then
  echo "  dist/opencode.exe 不存在，先执行 ./scripts/build.sh"
  exit 1
fi

echo "[4/4] 打包 portable exe"
cd app
# 关键：三个镜像 + Windows 原生路径的缓存目录（MSYS 路径会导致 7za ENOENT）
export ELECTRON_CACHE="C:\\Users\\$(whoami)\\AppData\\Local\\electron\\Cache"
export ELECTRON_BUILDER_CACHE="C:\\Users\\$(whoami)\\AppData\\Local\\eb-cache"
export ELECTRON_MIRROR="https://registry.npmmirror.com/-/binary/electron/"
export ELECTRON_BUILDER_BINARIES_MIRROR="https://registry.npmmirror.com/-/binary/electron-builder-binaries/"
"$BUN" x electron-builder@26.18.0 --win --x64 --config eb.config.json --publish never

cd ..
echo ""
echo "完成："
ls -lh dist-desktop/*.exe
