#!/usr/bin/env bash
# 构建可双击运行的原生桌面版（Electron）。
#
# ⚠️ 三个必须遵守的约束（都是实测踩出来的，违反任意一条都会「双击完全没反应」）：
#
#   1) 不要用 electron-builder 改写 exe
#      - 必须是 signAndEditExecutable: false + asar: false
#      - 改写过的 exe（rcedit / @electron/fuses / 注入 asar 完整性资源）
#        在这台机器上会直接崩溃：退出码 0x80000003，且不产生任何日志
#
#   2) 用 resources/app 目录模式，不要用 asar
#      - asar 内的 app 在这台机器上同样崩
#
#   3) 发布路径要短（总长 ≤ 约 60 字符）
#      - 实测：同一份文件在 D:\CBTest1\deeper\deepest\more\levels\here（42 字符）正常，
#        在 D:\Desktop\self_codebuddy\codebuddy-standalone\dist-desktop\CodeBuddy-portable
#        （78 字符）直接崩。中文路径本身没问题，是长度问题。
#      - 所以输出到 build-out/，并提示用户最终放到 D:\CodeBuddy 这类短路径
#
# 产出：build-out/CodeBuddy/  → 整个目录拷到短路径，双击 CodeBuddy.exe
set -e
cd "$(dirname "$0")/.."

ROOT="$(pwd)"
BUN="${BUN:-/d/Desktop/self_codebuddy/.tools/node_modules/.pnpm/bun@1.4.4/node_modules/bun/bin/bun.exe}"
ELECTRON_ZIP="${ELECTRON_ZIP:-C:/Users/付琛枫/AppData/Local/electron/Cache/90c54db56e1b76a4cc6f1a6e935d6ca8b6d8d2248feecbc24edbb7b07da39ff9/electron-v44.7.0-win32-x64.zip}"

OUT="$ROOT/build-out"
APP="$OUT/CodeBuddy"

echo "[1/5] 主进程 CJS bundle"
"$BUN" build src/helpers-entry.js --target=node --format=cjs --outfile=app/helpers.cjs

echo "[2/5] 解压官方 Electron 运行时（不改写 exe）"
rm -rf "$APP"; mkdir -p "$APP"
if [ ! -f "$ELECTRON_ZIP" ]; then
  echo "  ✗ 缺少 $ELECTRON_ZIP"
  echo "    下载：curl -L -o <zip> https://registry.npmmirror.com/-/binary/electron/44.7.0/electron-v44.7.0-win32-x64.zip"
  exit 1
fi
(cd "$APP" && tar -xf "$ELECTRON_ZIP")
mv "$APP/electron.exe" "$APP/CodeBuddy.exe"

echo "[3/5] 应用代码（resources/app 目录模式）"
mkdir -p "$APP/resources/app" "$APP/resources/web"
cp app/main.cjs app/helpers.cjs app/package.json "$APP/resources/app/"
cp -r web/. "$APP/resources/web/"

echo "[4/5] opencode 后端"
if [ ! -f dist/opencode.exe ]; then echo "  ✗ 缺少 dist/opencode.exe，先跑 ./scripts/build.sh"; exit 1; fi
cp dist/opencode.exe "$APP/resources/opencode.exe"

echo "[5/5] 校验 + 路径长度检查"
PLEN=$(echo -n "$APP" | wc -c)
for f in CodeBuddy.exe resources/app/main.cjs resources/app/helpers.cjs resources/web/index.html resources/web/client.js resources/opencode.exe; do
  [ -f "$APP/$f" ] && printf "  ✓ %s\n" "$f" || { printf "  ✗ 缺失 %s\n" "$f"; exit 1; }
done

echo ""
echo "构建完成：$APP"
if [ "$PLEN" -gt 60 ]; then
  echo ""
  echo "⚠️  当前路径 ${PLEN} 字符，超过 60 字符阈值，Chromium 可能直接崩溃（双击无反应）。"
  echo "    请把 build-out\\CodeBuddy 整个目录移到短路径，例如："
  echo "      D:\\CodeBuddy"
  echo "    然后再双击其中的 CodeBuddy.exe"
else
  echo "路径长度 ${PLEN} 字符，安全。可直接双击 $APP/CodeBuddy.exe"
fi
echo ""
echo "排障：日志在 %LOCALAPPDATA%\\CodeBuddy\\boot.log"
