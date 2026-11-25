/**
 * 用 Windows 自带 IExpress 把解包目录打成单一自解压 exe。
 *
 * 产物：dist-desktop/CodeBuddy-IDE-portable.exe
 * 运行：双击 → 自解压到临时目录 → 启动原生 Electron 窗口
 *
 * 完全离线，不依赖 electron-builder/NSIS/网络。
 */
import { writeFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve, basename } from 'node:path'
import { spawnSync } from 'node:child_process'

const APP_DIR = resolve('dist-desktop/CodeBuddy-win')
const OUT = resolve('dist-desktop/CodeBuddy-IDE-portable.exe')
const SED = resolve('dist-desktop/iexpress.sed')

function walk(dir, prefix = '') {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const rel = prefix === '' ? name : `${prefix}\\${name}`
    if (statSync(full).isDirectory()) out.push(...walk(full, rel))
    else out.push(rel)
  }
  return out
}

const files = walk(APP_DIR)
const fileLines = files.map((_, i) => `%FILE${i}%=`).join('\n')
const strLines = files.map((f, i) => `FILE${i}="${f}"`).join('\n')
const winDir = APP_DIR.replace(/\//g, '\\')

const sed = `[Version]
Class=IEXPRESS
SEDVersion=3
[Options]
PackagePurpose=InstallApp
ShowInstallProgramWindow=0
HideExtractAnimation=1
UseLongFileName=1
InsideCompressed=0
CAB_FixedSize=0
CAB_ResvCodeSigning=0
RebootMode=N
InstallPrompt=%InstallPrompt%
DisplayLicense=%DisplayLicense%
FinishMessage=%FinishMessage%
TargetName=%TargetName%
FriendlyName=%FriendlyName%
AppLaunched=%AppLaunched%
PostInstallCmd=%PostInstallCmd%
AdminQuietInstCmd=%AdminQuietInstCmd%
UserQuietInstCmd=%UserQuietInstCmd%
SourceFiles=SourceFiles
[Strings]
InstallPrompt=
DisplayLicense=
FinishMessage=
TargetName="${OUT}"
FriendlyName="CodeBuddy IDE Portable"
AppLaunched="CodeBuddy.exe"
PostInstallCmd=<None>
AdminQuietInstCmd=
UserQuietInstCmd=
${strLines}
[SourceFiles]
SourceFiles0="${winDir}\\"
[SourceFiles0]
${fileLines}
`
writeFileSync(SED, sed, 'utf-8')
console.log(`SED 已生成：${files.length} 个文件`)

const iexpress = 'C:\\Windows\\System32\\iexpress.exe'
const r = spawnSync(iexpress, ['/Q', '/N', SED], { windowsHide: true, stdio: 'inherit' })
console.log('IExpress exit:', r.status)
