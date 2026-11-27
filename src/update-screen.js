/**
 * 摸鱼模式：全屏「系统更新」伪装界面。
 *
 * 点击标题栏「摸鱼」→ 整屏显示对应平台的系统更新画面，像电脑正在升级。
 * 退出：Ctrl + Alt + Q（macOS 也可用 Cmd + Option + Q）。
 *
 * 用原生 DOM 实现（不走 React），避免与 client.js 的模块装载体系冲突。
 *
 * 平台样式：
 *   win32  → Windows 11 更新（蓝色渐变 + 圆环 + 「请勿关闭电脑」）
 *   darwin → macOS 更新（黑底白苹果 + 进度条 + 剩余时间）
 *   linux  → Ubuntu 更新（紫黑渐变 + 圆点 + 安装包列表）
 */

const CSS = `
.gufa-update{position:fixed;inset:0;z-index:2147483600;display:flex;flex-direction:column;
  align-items:center;justify-content:center;user-select:none;cursor:none;overflow:hidden;
  font-family:-apple-system,"Segoe UI",system-ui,sans-serif}
.gufa-update[data-plat="win32"]{background:linear-gradient(160deg,#0a2a4a 0%,#0e4a7a 45%,#136aa8 100%)}
.gufa-update[data-plat="win32"] .upd-win-ring{width:74px;height:74px;border-radius:50%;
  border:3px solid rgba(255,255,255,.18);border-top-color:#fff;animation:gufa-upd-spin 1.05s linear infinite}
.gufa-update[data-plat="win32"] .upd-win-title{margin-top:44px;font-size:26px;font-weight:400;color:#fff;letter-spacing:.4px}
.gufa-update[data-plat="win32"] .upd-win-sub{margin-top:12px;font-size:14px;color:rgba(255,255,255,.72)}
.gufa-update[data-plat="win32"] .upd-win-tip{position:absolute;bottom:46px;left:0;right:0;text-align:center;
  font-size:13px;color:rgba(255,255,255,.6)}

.gufa-update[data-plat="darwin"]{background:#000;color:#f5f5f7}
.gufa-update[data-plat="darwin"] .upd-mac-logo{margin-bottom:52px;opacity:.92}
.gufa-update[data-plat="darwin"] .upd-mac-bar{width:min(420px,62vw);height:6px;border-radius:3px;
  background:rgba(255,255,255,.16);overflow:hidden}
.gufa-update[data-plat="darwin"] .upd-mac-fill{height:100%;border-radius:3px;background:#f5f5f7;
  transition:width .9s cubic-bezier(.4,0,.2,1)}
.gufa-update[data-plat="darwin"] .upd-mac-title{margin-top:34px;font-size:15px;color:rgba(245,245,247,.86)}
.gufa-update[data-plat="darwin"] .upd-mac-time{margin-top:10px;font-size:13px;color:rgba(245,245,247,.5)}

.gufa-update[data-plat="linux"]{background:radial-gradient(circle at 50% 38%,#3b1f4e 0%,#1c1024 55%,#0c0710 100%);color:#eee}
.gufa-update[data-plat="linux"] .upd-lin-dots{display:flex;gap:14px;align-items:center;margin-bottom:42px}
.gufa-update[data-plat="linux"] .upd-lin-dot{width:13px;height:13px;border-radius:50%;background:#e95420;
  animation:gufa-upd-pulse 1.25s ease-in-out infinite}
.gufa-update[data-plat="linux"] .upd-lin-dot:nth-child(2){animation-delay:.16s}
.gufa-update[data-plat="linux"] .upd-lin-dot:nth-child(3){animation-delay:.32s}
.gufa-update[data-plat="linux"] .upd-lin-title{font-size:21px;font-weight:400;color:#f2eef5}
.gufa-update[data-plat="linux"] .upd-lin-pkg{margin-top:26px;font-family:ui-monospace,Menlo,Consolas,monospace;
  font-size:12px;color:rgba(238,238,238,.55);line-height:1.9;text-align:left;max-height:130px;overflow:hidden}

@keyframes gufa-upd-spin{to{transform:rotate(360deg)}}
@keyframes gufa-upd-pulse{0%,100%{opacity:.28;transform:scale(.82)}50%{opacity:1;transform:scale(1)}}
`

const STAGE_TEXT = {
  win32: ['正在配置更新', '正在安装更新', '正在清理', '更新即将完成'],
  darwin: ['正在安装 macOS 更新', '正在验证更新', '正在准备重新启动'],
  linux: ['正在解压软件包', '正在设置软件包', '正在处理触发器'],
}

const LINUX_PKGS = [
  'Setting up linux-image-6.8.0-45-generic (6.8.0-45.51) ...',
  'Setting up libc6:amd64 (2.39-0ubuntu8.2) ...',
  'Setting up python3.12 (3.12.3-0ubuntu2) ...',
  'Setting up openssh-server (1:9.6p1-3ubuntu13) ...',
  'Processing triggers for man-db (2.12.0-4) ...',
]

/** 识别当前平台（用于挑选伪装画面）。 */
export function detectPlatform() {
  try {
    const ua = navigator.userAgent
    if (/Mac|iPhone|iPad/.test(ua)) return 'darwin'
    if (/Win/.test(ua)) return 'win32'
    if (/Linux|X11/.test(ua)) return 'linux'
  } catch { /* ignore */ }
  return 'win32'
}

let active = null

/**
 * 打开全屏更新伪装。
 * @param {{ platform?: 'win32'|'darwin'|'linux', onExit?: () => void }} options
 */
export function openUpdateScreen(options = {}) {
  closeUpdateScreen()

  const platform = options.platform ?? detectPlatform()
  const root = document.createElement('div')
  root.className = 'gufa-update'
  root.setAttribute('data-plat', platform)
  root.setAttribute('role', 'presentation')

  const style = document.createElement('style')
  style.textContent = CSS
  root.appendChild(style)

  let progress = 3
  let stage = 0
  let pkgIndex = 1
  let raf = null

  // 按平台搭骨架
  let render = () => {}

  if (platform === 'win32') {
    root.innerHTML += `
      <div class="upd-win-ring"></div>
      <div class="upd-win-title"></div>
      <div class="upd-win-sub"></div>
      <div class="upd-win-tip">请保持计算机开启。更新完成后将自动重启。</div>`
    const title = root.querySelector('.upd-win-title')
    const sub = root.querySelector('.upd-win-sub')
    render = () => {
      title.textContent = STAGE_TEXT.win32[stage % STAGE_TEXT.win32.length]
      sub.textContent = `${Math.round(progress)}% 已完成`
    }
  } else if (platform === 'darwin') {
    root.innerHTML += `
      <svg class="upd-mac-logo" width="76" height="92" viewBox="0 0 170 200" fill="currentColor" aria-hidden="true">
        <path d="M150 106c0-24 20-36 21-37-12-17-30-19-36-19-15-2-30 9-38 9s-20-9-33-9C47 50 31 59 22 74c-17 30-4 74 12 98 8 12 18 25 30 24 12 0 17-8 32-8s19 8 32 8 21-12 29-24c9-13 13-26 13-27-1 0-25-10-25-39zM126 32c7-8 11-20 10-32-11 0-24 7-31 16-6 7-12 20-10 31 12 1 24-6 31-15z"/>
      </svg>
      <div class="upd-mac-bar"><div class="upd-mac-fill"></div></div>
      <div class="upd-mac-title"></div>
      <div class="upd-mac-time"></div>`
    const fill = root.querySelector('.upd-mac-fill')
    const title = root.querySelector('.upd-mac-title')
    const time = root.querySelector('.upd-mac-time')
    render = () => {
      fill.style.width = `${Math.max(2, progress)}%`
      title.textContent = STAGE_TEXT.darwin[stage % STAGE_TEXT.darwin.length]
      time.textContent = `剩余大约 ${Math.max(1, Math.round((100 - progress) / 4))} 分钟`
    }
  } else {
    root.innerHTML += `
      <div class="upd-lin-dots"><span class="upd-lin-dot"></span><span class="upd-lin-dot"></span><span class="upd-lin-dot"></span></div>
      <div class="upd-lin-title"></div>
      <div class="upd-lin-pkg"></div>`
    const title = root.querySelector('.upd-lin-title')
    const pkg = root.querySelector('.upd-lin-pkg')
    render = () => {
      title.textContent = STAGE_TEXT.linux[stage % STAGE_TEXT.linux.length]
      pkg.innerHTML = LINUX_PKGS.slice(0, pkgIndex).map((line) => {
        const div = document.createElement('div')
        div.textContent = line
        return div.outerHTML
      }).join('')
    }
  }

  render()

  // 进度推进：到 96% 停住（真实更新卡在最后一步最像）
  const progressTimer = setInterval(() => {
    if (progress >= 96) { progress = 96; return }
    const step = progress < 40 ? 1.4 : progress < 75 ? 0.7 : 0.25
    progress = Math.min(96, progress + step)
    render()
  }, 1100)

  const stageTimer = setInterval(() => {
    stage += 1
    render()
  }, 9000)

  const pkgTimer = platform === 'linux'
    ? setInterval(() => {
        pkgIndex = Math.min(LINUX_PKGS.length, pkgIndex + 1)
        render()
      }, 3200)
    : null

  // 退出：Ctrl/Cmd + Alt/Option + Q
  const onKey = (event) => {
    const mod = event.ctrlKey || event.metaKey
    if (mod && event.altKey && (event.key === 'q' || event.key === 'Q')) {
      event.preventDefault()
      event.stopPropagation()
      closeUpdateScreen()
      try { options.onExit?.() } catch { /* ignore */ }
    }
  }
  window.addEventListener('keydown', onKey, true)

  document.body.appendChild(root)

  active = {
    root,
    teardown() {
      clearInterval(progressTimer)
      clearInterval(stageTimer)
      if (pkgTimer !== null) clearInterval(pkgTimer)
      window.removeEventListener('keydown', onKey, true)
      if (root.parentNode !== null) root.parentNode.removeChild(root)
    },
  }
  return { platform }
}

/** 关闭伪装界面（幂等）。 */
export function closeUpdateScreen() {
  if (active === null) return
  try { active.teardown() } catch { /* ignore */ }
  active = null
}

/** 当前是否处于伪装中。 */
export function isUpdateScreenOpen() {
  return active !== null
}
