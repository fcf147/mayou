# 码友 (Mayou) 安装 / 卸载脚本
#
# 由同目录的 安装.bat / 卸载.bat 调用：
#   powershell -ExecutionPolicy Bypass -File setup.ps1 install
#   powershell -ExecutionPolicy Bypass -File setup.ps1 uninstall
#
# 安装做的事：
#   1. 复制程序到 %LOCALAPPDATA%\Programs\Mayou（不需要管理员权限）
#   2. 创建桌面快捷方式、开始菜单快捷方式
#   3. 写入注册表卸载项（控制面板「应用和功能」里能看到、能卸载）
#   4. 把卸载脚本一并放进安装目录
#
# 卸载做的事：
#   1. 结束正在运行的码友
#   2. 删除桌面 / 开始菜单快捷方式
#   3. 删除注册表卸载项
#   4. 删除安装目录（程序本体）

param(
  [Parameter(Position = 0)]
  [ValidateSet('install', 'uninstall')]
  [string]$Action = 'install'
)

$ErrorActionPreference = 'Stop'

$AppName    = '码友'
$AppNameEn  = 'Mayou'
$ExeName    = 'Mayou.exe'
$Publisher  = 'Mayou'
$Version    = '1.0.0'

$InstallDir = Join-Path $env:LOCALAPPDATA 'Programs\Mayou'
$DesktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) "$AppName.lnk"
$StartMenuDir = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\$AppName"
$UninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Mayou'
$AppRegKey    = 'HKCU:\Software\Mayou'

function Write-Step($msg) { Write-Host ""; Write-Host "  $msg" -ForegroundColor Cyan }
function Write-Ok($msg)   { Write-Host "    OK  $msg" -ForegroundColor Green }
function Write-Warn2($msg){ Write-Host "    !!  $msg" -ForegroundColor Yellow }

# ────────────────────────────────────────────────────────────
#  安装
# ────────────────────────────────────────────────────────────
function Do-Install {
  $sourceDir = $PSScriptRoot

  Write-Host ""
  Write-Host "  ============================================" -ForegroundColor White
  Write-Host "   $AppName $Version  安装程序" -ForegroundColor White
  Write-Host "  ============================================" -ForegroundColor White

  # 源文件检查
  if (-not (Test-Path (Join-Path $sourceDir $ExeName))) {
    Write-Host ""
    Write-Host "  [错误] 当前目录找不到 $ExeName" -ForegroundColor Red
    Write-Host "         请把整个解压目录一起移动，不要只复制安装脚本。" -ForegroundColor Red
    Read-Host "按回车退出"
    exit 1
  }

  # 已安装？询问是否覆盖
  if (Test-Path (Join-Path $InstallDir $ExeName)) {
    Write-Host ""
    Write-Host "  检测到已安装的 $AppName（$InstallDir）" -ForegroundColor Yellow
    Write-Host "  继续将覆盖程序文件。你的设置、会话记录、SSH 配置都会保留。" -ForegroundColor Yellow
    $ans = Read-Host "  继续吗？(Y/N)"
    if ($ans -notmatch '^[Yy]') {
      Write-Host "  已取消。" -ForegroundColor Yellow
      Read-Host "按回车退出"
      exit 0
    }
  }

  Write-Step "1/4  复制程序文件到 $InstallDir"

  # 先结束正在运行的实例，否则文件被占用复制会失败
  Get-Process -Name 'Mayou' -ErrorAction SilentlyContinue | ForEach-Object {
    try { $_.Kill(); $_.WaitForExit(3000) } catch { }
  }
  Start-Sleep -Milliseconds 500

  if (-not (Test-Path $InstallDir)) {
    New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
  }

  # 复制全部文件（排除安装脚本自身，它们会被单独放到安装目录）
  $skipNames = @('setup.ps1', '安装.bat', '卸载.bat', 'install.bat', 'uninstall.bat')
  $copied = 0
  Get-ChildItem -Path $sourceDir -Recurse -Force | ForEach-Object {
    $rel = $_.FullName.Substring($sourceDir.Length).TrimStart('\')
    if ($skipNames -contains $_.Name) { return }
    $target = Join-Path $InstallDir $rel
    if ($_.PSIsContainer) {
      if (-not (Test-Path $target)) { New-Item -ItemType Directory -Path $target -Force | Out-Null }
    } else {
      $parent = Split-Path $target -Parent
      if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
      Copy-Item -Path $_.FullName -Destination $target -Force
      $copied++
    }
  }
  Write-Ok "已复制 $copied 个文件"

  Write-Step "2/4  创建快捷方式"

  $exePath  = Join-Path $InstallDir $ExeName
  $iconPath = Join-Path $InstallDir 'resources\icon.ico'
  $shell = New-Object -ComObject WScript.Shell

  # 桌面
  $sc = $shell.CreateShortcut($DesktopLnk)
  $sc.TargetPath       = $exePath
  $sc.WorkingDirectory = $InstallDir
  if (Test-Path $iconPath) { $sc.IconLocation = "$iconPath,0" }
  $sc.Description      = "$AppName - AI 代码编辑器"
  $sc.Save()
  Write-Ok "桌面快捷方式"

  # 开始菜单
  if (-not (Test-Path $StartMenuDir)) { New-Item -ItemType Directory -Path $StartMenuDir -Force | Out-Null }
  $sc2 = $shell.CreateShortcut((Join-Path $StartMenuDir "$AppName.lnk"))
  $sc2.TargetPath       = $exePath
  $sc2.WorkingDirectory = $InstallDir
  if (Test-Path $iconPath) { $sc2.IconLocation = "$iconPath,0" }
  $sc2.Description      = "$AppName - AI 代码编辑器"
  $sc2.Save()
  Write-Ok "开始菜单快捷方式"

  Write-Step "3/4  写入注册表（控制面板可卸载）"

  if (-not (Test-Path $UninstallKey)) { New-Item -Path $UninstallKey -Force | Out-Null }
  $uninstallBat = Join-Path $InstallDir '卸载.bat'

  New-Item -Path $AppRegKey -Force | Out-Null
  Set-ItemProperty -Path $AppRegKey -Name 'InstallDir' -Value $InstallDir
  Set-ItemProperty -Path $AppRegKey -Name 'Version'    -Value $Version

  Set-ItemProperty -Path $UninstallKey -Name 'DisplayName'     -Value "$AppName $Version"
  Set-ItemProperty -Path $UninstallKey -Name 'DisplayVersion'  -Value $Version
  Set-ItemProperty -Path $UninstallKey -Name 'Publisher'       -Value $Publisher
  Set-ItemProperty -Path $UninstallKey -Name 'DisplayIcon'     -Value $exePath
  Set-ItemProperty -Path $UninstallKey -Name 'InstallLocation' -Value $InstallDir
  Set-ItemProperty -Path $UninstallKey -Name 'UninstallString' -Value "`"$uninstallBat`""
  Set-ItemProperty -Path $UninstallKey -Name 'QuietUninstallString' -Value "`"$uninstallBat`""
  # 不在控制面板显示「修改/修复」，避免误点
  New-ItemProperty -Path $UninstallKey -Name 'NoModify' -Value 1 -PropertyType DWord -Force | Out-Null
  New-ItemProperty -Path $UninstallKey -Name 'NoRepair' -Value 1 -PropertyType DWord -Force | Out-Null

  # 估算体积，让控制面板显示大小
  try {
    $size = (Get-ChildItem $InstallDir -Recurse -Force -ErrorAction SilentlyContinue |
             Measure-Object -Property Length -Sum).Sum
    if ($size -gt 0) {
      New-ItemProperty -Path $UninstallKey -Name 'EstimatedSize' `
        -Value ([int]($size / 1KB)) -PropertyType DWord -Force | Out-Null
    }
  } catch { }

  Write-Ok "已注册到「应用和功能」"

  Write-Step "4/4  写入卸载脚本"

  # 卸载脚本放进安装目录
  Copy-Item -Path (Join-Path $PSScriptRoot 'setup.ps1') -Destination (Join-Path $InstallDir 'setup.ps1') -Force
  $uninstallBatSrc = Join-Path $PSScriptRoot '卸载.bat'
  if (Test-Path $uninstallBatSrc) {
    Copy-Item -Path $uninstallBatSrc -Destination $uninstallBat -Force
  }
  Write-Ok "卸载脚本已就位"

  Write-Host ""
  Write-Host "  ============================================" -ForegroundColor Green
  Write-Host "   安装完成！" -ForegroundColor Green
  Write-Host "  ============================================" -ForegroundColor Green
  Write-Host ""
  Write-Host "   安装位置：$InstallDir"
  Write-Host "   启动方式：桌面「$AppName」快捷方式，或开始菜单"
  Write-Host "   卸载方式：控制面板 → 应用和功能 → $AppName"
  Write-Host "             或运行安装目录下的 卸载.bat"
  Write-Host ""

  $run = Read-Host "  现在启动 $AppName 吗？(Y/N)"
  if ($run -match '^[Yy]') {
    Start-Process -FilePath $exePath -WorkingDirectory $InstallDir
  }
}

# ────────────────────────────────────────────────────────────
#  卸载
# ────────────────────────────────────────────────────────────
function Do-Uninstall {
  Write-Host ""
  Write-Host "  ============================================" -ForegroundColor White
  Write-Host "   卸载 $AppName" -ForegroundColor White
  Write-Host "  ============================================" -ForegroundColor White
  Write-Host ""
  Write-Host "  将删除：程序文件、快捷方式、注册表项" -ForegroundColor Yellow
  Write-Host "  会保留：你的设置、会话记录、SSH 配置" -ForegroundColor Yellow
  Write-Host "         （在 %APPDATA%\Mayou IDE 目录）" -ForegroundColor Yellow
  Write-Host ""

  $ans = Read-Host "  确认卸载？(Y/N)"
  if ($ans -notmatch '^[Yy]') {
    Write-Host "  已取消。" -ForegroundColor Yellow
    Read-Host "按回车退出"
    exit 0
  }

  Write-Step "1/4  结束正在运行的进程"
  Get-Process -Name 'Mayou' -ErrorAction SilentlyContinue | ForEach-Object {
    try { $_.Kill(); $_.WaitForExit(3000) } catch { }
  }
  Start-Sleep -Milliseconds 800
  Write-Ok "已结束"

  Write-Step "2/4  删除快捷方式"
  foreach ($lnk in @($DesktopLnk, (Join-Path $StartMenuDir "$AppName.lnk"))) {
    if (Test-Path $lnk) { Remove-Item $lnk -Force -ErrorAction SilentlyContinue }
  }
  if (Test-Path $StartMenuDir) { Remove-Item $StartMenuDir -Recurse -Force -ErrorAction SilentlyContinue }
  Write-Ok "已删除"

  Write-Step "3/4  清理注册表"
  Remove-Item $UninstallKey -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item $AppRegKey   -Recurse -Force -ErrorAction SilentlyContinue
  Write-Ok "已清理"

  Write-Step "4/4  删除程序文件"
  if (Test-Path $InstallDir) {
    try {
      Remove-Item $InstallDir -Recurse -Force -ErrorAction Stop
      Write-Ok "已删除 $InstallDir"
    } catch {
      Write-Warn2 "部分文件删除失败，可能仍被占用：$($_.Exception.Message)"
      Write-Warn2 "请手动删除：$InstallDir"
    }
  } else {
    Write-Ok "目录不存在，跳过"
  }

  Write-Host ""
  Write-Host "  ============================================" -ForegroundColor Green
  Write-Host "   卸载完成" -ForegroundColor Green
  Write-Host "  ============================================" -ForegroundColor Green
  Write-Host ""
  Write-Host "   如需彻底清除用户数据，可手动删除："
  Write-Host "   $env:APPDATA\Mayou IDE"
  Write-Host ""
  Read-Host "按回车退出"
}

# ── 入口 ──
try {
  if ($Action -eq 'install') { Do-Install } else { Do-Uninstall }
} catch {
  Write-Host ""
  Write-Host "  [出错] $($_.Exception.Message)" -ForegroundColor Red
  Write-Host ""
  Read-Host "按回车退出"
  exit 1
}
