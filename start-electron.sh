#!/usr/bin/env bash
# 原生窗口版启动器（本机验证用）。
#
# 注意：必须在普通终端手动运行（不在 DSH 沙箱内），因为 Electron 需要
# 创建原生窗口、且 DSH 沙箱设置了 ELECTRON_RUN_AS_NODE=1。
#
# 用法：./start-electron.sh [--root <工作区>]
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
ELECTRON="/d/Desktop/self_codebuddy/opencode-full/node_modules/electron/dist/electron.exe"

# 关键：清掉 DSH 注入的 RUN_AS_NODE，否则 Electron 会以纯 Node 模式启动
unset ELECTRON_RUN_AS_NODE

exec "$ELECTRON" "$HERE/src/electron-main.cjs" "$@"
