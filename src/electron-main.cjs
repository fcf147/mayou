/**
 * Electron 主进程入口（CJS）。
 *
 * Electron 的 electron 模块在 ESM 下不提供具名导出，所以用 CJS 入口，
 * 再用动态 import() 加载 ESM 的 server / bridge 模块。
 */
const electron = require('electron')
const { app, BrowserWindow, dialog } = electron
const { dirname, join, resolve } = require('node:path')

const webDir = join(__dirname, '..', 'web')
let win = null
let serverInfo = null

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name)
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback
}

async function boot() {
  const bridge = await import('./opencode-bridge.js')
  const {
    createApp, registerCoreRoutes, registerGitRoutes,
    registerOpencodeRoutes, startServer,
  } = await import('./server.js')

  const root = resolve(arg('root', process.cwd()))
  const { api, state } = createApp({ root })
  registerCoreRoutes(api, state)
  registerGitRoutes(api, state)
  registerOpencodeRoutes(api, state, bridge)

  serverInfo = await startServer({
    state,
    routes: api.routes,
    streams: api.streams,
    staticDir: webDir,
    port: 0,
  })

  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#1e1e1e',
    title: '古法编程 · opencode',
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  })

  await win.loadURL(`http://127.0.0.1:${serverInfo.port}/`)
  win.on('closed', () => { win = null })
}

app.whenReady().then(boot).catch((error) => {
  dialog.showErrorBox('启动失败', String(error?.stack ?? error))
  app.quit()
})

app.on('window-all-closed', () => {
  try { serverInfo?.server?.close() } catch { /* 忽略 */ }
  app.quit()
})
