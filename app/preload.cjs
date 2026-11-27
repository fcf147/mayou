/**
 * Preload：只暴露必要的最小桥。
 *
 * 前端（client.js）的「选择工作区 / 新建工作区」需要原生目录对话框，
 * 它通过 G.ctx.get('uiWorkspace').pickDirectory() 调用；宿主那边会转到
 * window.__pickDirectory。这里把它桥到主进程 IPC。
 *
 * 保持 contextIsolation: true，不暴露 node 能力给页面。
 */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('__pickDirectory', async () => {
  try {
    return await ipcRenderer.invoke('codebuddy:pickDirectory')
  } catch {
    return null
  }
})

// 系统通知：{ title, body, silent? }
contextBridge.exposeInMainWorld('__notify', async (payload) => {
  try {
    return await ipcRenderer.invoke('codebuddy:notify', payload ?? {})
  } catch {
    return { ok: false, reason: 'ipc-error' }
  }
})

// 主题切换时同步原生窗口外观（消除深色界面顶白边）
contextBridge.exposeInMainWorld('__setWindowTheme', async (theme) => {
  try {
    return await ipcRenderer.invoke('codebuddy:setTheme', theme ?? 'dark')
  } catch {
    return { ok: false, reason: 'ipc-error' }
  }
})

// 原生菜单栏显示/隐藏
contextBridge.exposeInMainWorld('__setMenuBar', async (show) => {
  try {
    return await ipcRenderer.invoke('codebuddy:setMenuBar', show === true)
  } catch {
    return { ok: false, reason: 'ipc-error' }
  }
})

// 摸鱼（全屏系统更新伪装）：进出时切换真正的全屏 + 注册全局退出快捷键
contextBridge.exposeInMainWorld('__updateScreen', async (open) => {
  try {
    return await ipcRenderer.invoke('codebuddy:updateScreen', open === true)
  } catch {
    return null
  }
})

// 主进程捕获到全局 Ctrl+Alt+Q 时通知页面退出
contextBridge.exposeInMainWorld('__onUpdateScreenExit', (cb) => {
  if (typeof cb !== 'function') return
  ipcRenderer.on('codebuddy:updateScreenExit', () => {
    try { cb() } catch { /* ignore */ }
  })
})
