#!/usr/bin/env bash
# 构建「码友」可双击运行的原生桌面版（Electron）。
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
#      - 所以输出到 build-out/，并提示用户最终放到 D:\Mayou 这类短路径
#
# 产出：build-out/Mayou/  → 整个目录拷到短路径，双击 Mayou.exe
set -e
cd "$(dirname "$0")/.."

ROOT="$(pwd)"
BUN="${BUN:-/d/Desktop/self_codebuddy/.tools/node_modules/.pnpm/bun@1.4.4/node_modules/bun/bin/bun.exe}"
ELECTRON_ZIP="${ELECTRON_ZIP:-C:/Users/付琛枫/AppData/Local/electron/Cache/90c54db56e1b76a4cc6f1a6e935d6ca8b6d8d2248feecbc24edbb7b07da39ff9/electron-v44.7.0-win32-x64.zip}"

OUT="$ROOT/build-out"
APP="$OUT/Mayou"

echo "[1/6] 主进程 CJS bundle"
"$BUN" build src/helpers-entry.js --target=node --format=cjs --outfile=app/helpers.cjs --external=cpu-features

echo "[2/6] 解压官方 Electron 运行时（不改写 exe）"
rm -rf "$APP"; mkdir -p "$APP"
if [ ! -f "$ELECTRON_ZIP" ]; then
  echo "  ✗ 缺少 $ELECTRON_ZIP"
  echo "    下载：curl -L -o <zip> https://registry.npmmirror.com/-/binary/electron/44.7.0/electron-v44.7.0-win32-x64.zip"
  exit 1
fi
(cd "$APP" && tar -xf "$ELECTRON_ZIP")
mv "$APP/electron.exe" "$APP/Mayou.exe"

echo "[3/6] 应用代码（resources/app 目录模式）"
mkdir -p "$APP/resources/app" "$APP/resources/web"
cp app/main.cjs app/helpers.cjs app/preload.cjs app/package.json "$APP/resources/app/"
cp -r web/. "$APP/resources/web/"

echo "[4/6] 编辑器与终端资源（Monaco / xterm）"
# 必须放在 resources/vendor，main.cjs 通过 findResource('vendor/...') 找它；
# 漏了这一步，编辑器会退化成 textarea、终端打不开。
if [ ! -d vendor/monaco ] || [ ! -d vendor/xterm ]; then
  echo "  ✗ 缺少 vendor/monaco 或 vendor/xterm"
  exit 1
fi
rm -rf "$APP/resources/vendor"
cp -r vendor "$APP/resources/vendor"

echo "[5/6] 应用图标与 opencode 配置"
if [ -f build/icon.ico ]; then
  cp build/icon.ico "$APP/resources/icon.ico"
else
  echo "  ⚠ build/icon.ico 不存在，跳过（跑 python scripts/make-icon.py 生成）"
fi
# main.cjs 用 findResource('opencode.json')，即 resources 根目录
cp web/opencode.json "$APP/resources/opencode.json"

echo "[6/7] opencode 后端 + 校验"
if [ ! -f dist/opencode.exe ]; then echo "  ✗ 缺少 dist/opencode.exe，先跑 ./scripts/build.sh"; exit 1; fi
cp dist/opencode.exe "$APP/resources/opencode.exe"

echo "[7/7] 体积精简"
# Electron 默认带 55 个语言包（49MB），只保留中文（含繁体）与英文。
# 删掉其他语言不影响功能，Chromium 找不到对应 .pak 时会回退到 en-US。
if [ -d "$APP/locales" ]; then
  BEFORE=$(du -sm "$APP/locales" | cut -f1)
  find "$APP/locales" -maxdepth 1 -type f -name '*.pak' \
    ! -name 'zh-CN.pak' ! -name 'zh-TW.pak' ! -name 'en-US.pak' -delete
  AFTER=$(du -sm "$APP/locales" | cut -f1)
  echo "  locales: ${BEFORE}MB → ${AFTER}MB（保留 zh-CN / zh-TW / en-US）"
fi
# Chromium 的完整许可文本 20MB，MIT 要求的许可声明已在 LICENSE 里给出
if [ -f "$APP/LICENSES.chromium.html" ]; then
  rm -f "$APP/LICENSES.chromium.html"
  echo "  已移除 LICENSES.chromium.html（20MB）"
fi

PLEN=$(echo -n "$APP" | wc -c)
for f in Mayou.exe \
         resources/app/main.cjs resources/app/preload.cjs resources/app/helpers.cjs \
         resources/web/index.html resources/web/client.js \
         resources/vendor/monaco/vs/loader.js \
         resources/opencode.exe resources/opencode.json resources/icon.ico; do
  [ -f "$APP/$f" ] && printf "  ✓ %s\n" "$f" || { printf "  ✗ 缺失 %s\n" "$f"; exit 1; }
done

echo ""
echo "构建完成：$APP"
if [ "$PLEN" -gt 60 ]; then
  echo ""
  echo "⚠️  当前路径 ${PLEN} 字符，超过 60 字符阈值，Chromium 可能直接崩溃（双击无反应）。"
  echo "    请把 build-out\\Mayou 整个目录移到短路径，例如："
  echo "      D:\\Mayou"
  echo "    然后再双击其中的 Mayou.exe"
else
  echo "路径长度 ${PLEN} 字符，安全。可直接双击 $APP/Mayou.exe"
fi
echo ""
echo "排障：日志在 %LOCALAPPDATA%\\Mayou\\boot.log"
