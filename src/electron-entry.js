/**
 * Electron 主进程入口。会被 bun 打包成单个 CJS 文件（electron 作为 external）。
 *
 * 与浏览器版的区别：
 *  - 前端从磁盘 web/ 目录读（随包打入 resources）
 *  - opencode.exe 从 resources 里找（随包打入）
 *  - 不依赖 Bun 运行时的 text loader
 */
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { app, BrowserWindow, dialog, ipcMain } = require('electron')
const { dirname, join, resolve } = require('node:path')
const { existsSync } = require('node:fs')

import * as bridge from './opencode-bridge.js'
import {
  createApp, registerCoreRoutes, registerGitRoutes,
  registerOpencodeRoutes, startServer,
} from './server.js'

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name)
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback
}

/** resources 路径：开发时是 web/ 与 dist/opencode.exe；打包后在 process.resourcesPath。 */
function resourcePath(name) {
  const candidates = [
    join(process.resourcesPath ?? '', name),
    join(__dirname, name),
    join(__dirname, '..', name),
    join(__dirname, '..', 'web', name),
    join(__dirname, 'web', name),
  ]
  for (const c of candidates) if (existsSync(c)) return c
  return candidates[0]
}

let win = null
let serverInfo = null

async function boot() {
  // 让 bridge 能找到打包内的 opencode.exe
  const oc = resourcePath('opencode.exe')
  if (existsSync(oc)) process.env.OPENCODE_BIN = oc

  const webDir = resourcePath('web')
  const { api, state } = createApp({ root: resolve(arg('root', app.getPath('documents'))) })
  registerCoreRoutes(api, state)
  registerGitRoutes(api, state)
  registerOpencodeRoutes(api, state, bridge)

  serverInfo = await startServer({
    state, routes: api.routes, streams: api.streams,
    staticDir: webDir, port: 0,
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
  dialog.showErrorBox('启动失败', String(e?.stack ?? e))
  app.quit()
})
app.on('window-all-closed', () => {
  try { serverInfo?.server?.close() } catch { /* ignore */ }
  app.quit()
})
