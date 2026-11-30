@echo off
chcp 65001 >nul
title 码友 安装程序
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup.ps1" install
