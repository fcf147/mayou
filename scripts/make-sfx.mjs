#!/usr/bin/env node
/**
 * 打「一键解压」自解压包。
 *
 * 产物：build-out/Mayou-1.0.0-setup.exe
 * 双击 → 解压到「下载/桌面」等用户选定目录 → 用户运行包内「安装.bat」完成安装
 *
 * 设计取舍：
 *   不做「解压后自动安装」，因为自动跑 ps1 会被杀软拦截，
 *   而且用户看不清到底装到了哪。让用户双击一次「安装.bat」更透明。
 *
 * 用 7-Zip 基础版 SFX（7z.sfx）即可：它只负责解压，
 * 不需要 config.txt，也就没有「配置读不到」的一堆坑。
 *
 * 压缩等级 -mx=9 + LZMA2 字典 128MB，把 558MB 压到尽量小。
 */
import { writeFileSync, statSync, existsSync, mkdirSync, unlinkSync, readFileSync, copyFileSync, readdirSync, rmSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { spawnSync } from 'node:child_process'

const VERSION = process.env.PRODUCT_VERSION ?? '1.0.0'
const APP_DIR = resolve('build-out/Mayou')
const SEVEN_ZIP = process.env.SEVEN_ZIP ?? 'D:\\Program Files\\7-Zip\\7z.exe'
const SFX_MODULE = process.env.SFX_MODULE ?? 'D:\\Program Files\\7-Zip\\7z.sfx'
const OUT = resolve(`build-out/Mayou-${VERSION}-setup.exe`)
const ARCHIVE = resolve('build-out/mayou-payload.7z')
const STAGE = resolve('build-out/sfx-stage')

const EXE_NAME = 'Mayou.exe'

if (!existsSync(join(APP_DIR, EXE_NAME))) {
  console.error(`✗ 源目录缺少 ${EXE_NAME}：${APP_DIR}`)
  console.error('  先跑 ./scripts/build-desktop.sh')
  process.exit(1)
}
if (!existsSync(SEVEN_ZIP)) {
  console.error(`✗ 找不到 7-Zip：${SEVEN_ZIP}`)
  process.exit(1)
}
if (!existsSync(SFX_MODULE)) {
  console.error(`✗ 找不到 SFX 模块：${SFX_MODULE}`)
  process.exit(1)
}

/* ── 1) staging：应用文件 + 安装脚本 + 说明 ── */
console.log('[1/4] 准备 staging…')
rmSync(STAGE, { recursive: true, force: true })
mkdirSync(STAGE, { recursive: true })

copyTree(APP_DIR, STAGE)

for (const name of ['setup.ps1', '安装.bat', '卸载.bat']) {
  const src = resolve('scripts', name)
  if (!existsSync(src)) {
    console.error(`✗ 缺少 ${src}`)
    process.exit(1)
  }
  copyFileSync(src, join(STAGE, name))
}

// 给最终用户的简短说明
writeFileSync(
  join(STAGE, '使用说明.txt'),
  [
    '码友 Mayou ' + VERSION,
    '',
    '【安装】',
    '  1. 双击「安装.bat」',
    '  2. 按提示确认，会自动复制到本机并创建桌面快捷方式',
    '  3. 安装完成后从桌面「码友」启动',
    '',
    '【卸载】',
    '  方式一：控制面板 → 应用和功能 → 码友 → 卸载',
    '  方式二：运行安装目录下的「卸载.bat」',
    '',
    '【注意】',
    '  安装.bat 需要与 Mayou.exe 在同一目录，',
    '  请不要把安装.bat 单独复制出去。',
    '',
    '  如果 Windows 提示「已保护你的电脑」，',
    '  点「更多信息」→「仍要运行」即可（未购买代码签名证书）。',
    '',
    '  你的设置与会话记录保存在：',
    '  %APPDATA%\\Mayou IDE',
    '',
  ].join('\r\n'),
  'utf8'
)
console.log('     staging 就绪')

/* ── 2) 高压缩打包 ── */
if (existsSync(ARCHIVE)) unlinkSync(ARCHIVE)
console.log('[2/4] 压缩中（-mx=9，558MB 需要较长时间）…')
const r = spawnSync(
  SEVEN_ZIP,
  ['a', '-t7z', '-mx=9', '-m0=LZMA2', '-md=128m', '-mmt=on', ARCHIVE, '*', '-r'],
  { stdio: 'inherit', windowsHide: true, cwd: STAGE }
)
if (r.status !== 0) {
  console.error(`✗ 压缩失败：${r.status}`)
  process.exit(1)
}
const arcMB = (statSync(ARCHIVE).size / 1048576).toFixed(1)
console.log(`     压缩后 ${arcMB} MB`)

/* ── 3) 拼接：7z.sfx + 归档 ──
 * 基础版 SFX 不含配置区，直接拼归档即可。
 * 双击后它会把归档解压到用户选择/临时目录。
 */
console.log('[3/4] 组装 exe…')
if (existsSync(OUT)) unlinkSync(OUT)
writeFileSync(OUT, Buffer.concat([readFileSync(SFX_MODULE), readFileSync(ARCHIVE)]))

/* ── 4) 校验 ── */
console.log('[4/4] 校验…')
const probe = spawnSync(SEVEN_ZIP, ['t', OUT], { stdio: 'pipe', windowsHide: true, encoding: 'utf8' })
if (probe.status !== 0) {
  console.error('✗ 归档自检失败')
  console.error(probe.stdout ?? '')
  process.exit(1)
}

const mb = (statSync(OUT).size / 1048576).toFixed(1)
console.log(`\n✓ 完成：${OUT}（${mb} MB）`)
console.log('  双击解压后，运行包内「安装.bat」完成安装。')

function copyTree(src, dst, skip = new Set()) {
  for (const name of readdirSync(src)) {
    if (skip.has(name)) continue
    const s = join(src, name)
    const d = join(dst, name)
    if (statSync(s).isDirectory()) {
      mkdirSync(d, { recursive: true })
      copyTree(s, d, skip)
    } else {
      copyFileSync(s, d)
    }
  }
}
