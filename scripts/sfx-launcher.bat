@echo off
chcp 65001 >nul
setlocal
rem ============================================================
rem  码友 启动器
rem  由自解压包解压后自动调用：
rem    1) 在桌面创建快捷方式（若尚未存在）
rem    2) 启动码友
rem ============================================================

set "APPDIR=%~dp0"
set "APPDIR=%APPDIR:~0,-1%"
set "EXE=%APPDIR%\Mayou.exe"

if not exist "%EXE%" (
  echo [错误] 找不到 %EXE%
  pause
  exit /b 1
)

rem ---- 1) 创建桌面快捷方式 ----
set "LNK=%USERPROFILE%\Desktop\码友.lnk"
set "ICON=%APPDIR%\resources\icon.ico"

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$s=(New-Object -ComObject WScript.Shell).CreateShortcut('%LNK%');" ^
  "$s.TargetPath='%EXE%';" ^
  "$s.WorkingDirectory='%APPDIR%';" ^
  "if (Test-Path '%ICON%') { $s.IconLocation='%ICON%,0' };" ^
  "$s.Description='码友 - AI 代码编辑器';" ^
  "$s.Save()" >nul 2>&1

if exist "%LNK%" (
  echo [完成] 已在桌面创建快捷方式
) else (
  echo [提示] 快捷方式创建失败，可直接双击 Mayou.exe 使用
)

rem ---- 2) 启动 ----
start "" "%EXE%"
exit /b 0
