#!/usr/bin/env bash
# 一键出包：构建应用 → 打自解压安装包
#
# 产出：
#   build-out/Mayou/                 可直接运行的目录（绿色版）
#   build-out/Mayou-<版本>-setup.exe 自解压安装包（约 160MB）
#
# 安装包内含：
#   Mayou.exe 与全部运行文件
#   安装.bat  / 卸载.bat  / setup.ps1  / 使用说明.txt
# 用户双击解压后运行「安装.bat」，会：
#   复制到 %LOCALAPPDATA%\Programs\Mayou
#   建桌面与开始菜单快捷方式
#   写入控制面板卸载项
set -e
cd "$(dirname "$0")/.."

VERSION="${PRODUCT_VERSION:-1.0.0}"
NODE="${NODE:-/c/Users/付琛枫/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe}"

echo "=========================================="
echo " 构建码友 $VERSION"
echo "=========================================="

./scripts/build-desktop.sh

echo ""
echo "== 打自解压安装包 =="
PRODUCT_VERSION="$VERSION" "$NODE" scripts/make-sfx.mjs

echo ""
echo "=========================================="
echo " 完成"
echo "=========================================="
echo ""
ls -lh build-out/Mayou-*.exe 2>/dev/null | awk '{printf "  %-40s %s\n", $9, $5}'
echo ""
echo " 发给用户后：双击解压 → 运行包内「安装.bat」"
echo ""
