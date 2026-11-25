/**
 * Electron 主进程（纯 CJS）。
 * electron 与 helpers.cjs 都是普通 require，打包后路径稳定。
 */
const { app, BrowserWindow, dialog } = require('electron')
const { join, resolve } = require('node:path')
const { existsSync } = require('node:fs')
const { bridge, server } = require('./helpers.cjs')

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name)
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback
}

function findResource(name) {
  const candidates = [
    join(process.resourcesPath ?? '', name),
    join(__dirname, name),
    join(__dirname, '..', name),
    join(__dirname, '..', 'web', name),
  ]
  for (const c of candidates) {
    try { if (existsSync(c)) return c } catch { /* ignore */ }
  }
  return candidates[0]
}

let win = null
let serverInfo = null

async function boot() {
  const oc = findResource('opencode.exe')
  if (existsSync(oc)) process.env.OPENCODE_BIN = oc

  const webDir = findResource('web')
  const { api, state } = server.createApp({ root: resolve(arg('root', app.getPath('documents'))) })
  server.registerCoreRoutes(api, state)
  server.registerGitRoutes(api, state)
  server.registerOpencodeRoutes(api, state, bridge)

  serverInfo = await server.startServer({
    state, routes: api.routes, streams: api.streams, staticDir: webDir, port: 0,
  })

  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600,
    backgroundColor: '#1e1e1e',
    title: '古法编程 · opencode',
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  })
  await win.loadURL(`http://127.0.0.1:${serverInfo.port}/`)
  win.on('closed', () => { win = null })
}

app.whenReady().then(boot).catch((e) => {
  dialog.showErrorBox('启动失败', String(e && e.stack ? e.stack : e))
  app.quit()
})
app.on('window-all-closed', () => {
  try { if (serverInfo && serverInfo.server) serverInfo.server.close() } catch { /* ignore */ }
  app.quit()
})
