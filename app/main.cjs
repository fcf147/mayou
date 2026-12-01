/**
 * Electron 主进程（纯 CJS）。
 *
 * 启动可靠性要点（都踩过坑）：
 *  - 虚拟显卡/远程桌面下 Electron 常静默闪退 → 必须在 ready 前 disableHardwareAcceleration
 *  - 双击运行是 GUI 子系统，没有控制台 → 一切错误写入 %LOCALAPPDATA%\Mayou\boot.log
 *  - 前端放 resources/web（extraResources），不放 asar，避免 fs 路径探测歧义
 */
const path = require('node:path')
const fs = require('node:fs')

// ---- 最早期的日志设施：任何一步失败都要留痕 ----
let LOG_FILE = null
function logLine(msg) {
  try {
    if (LOG_FILE === null) {
      const base = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '.', 'AppData', 'Local')
      const dir = path.join(base, 'Mayou')
      fs.mkdirSync(dir, { recursive: true })
      LOG_FILE = path.join(dir, 'boot.log')
      try { fs.writeFileSync(LOG_FILE, '') } catch { /* keep appending to old */ }
    }
    fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${msg}\n`)
  } catch { /* 日志本身绝不能再抛 */ }
}

logLine('=== boot ===')
logLine('argv=' + JSON.stringify(process.argv))
logLine('execPath=' + process.execPath)
logLine('__dirname=' + __dirname)
logLine('resourcesPath=' + (process.resourcesPath || '(none)'))
logLine('ELECTRON_RUN_AS_NODE=' + String(process.env.ELECTRON_RUN_AS_NODE))

// ---- 虚拟 GPU 兼容：必须在 ready 之前调用 ----
const { app, BrowserWindow, dialog, shell, ipcMain, Menu, globalShortcut, Notification, nativeTheme } = require('electron')
try {
  app.disableHardwareAcceleration()
  logLine('disableHardwareAcceleration OK')
} catch (e) { logLine('disableHardwareAcceleration FAILED: ' + e) }

// 追加开关，进一步规避虚拟显卡 / 沙箱问题
for (const sw of ['disable-gpu', 'disable-gpu-compositing', 'disable-software-rasterizer', 'no-sandbox']) {
  try { app.commandLine.appendSwitch(sw) } catch { /* ignore */ }
}
logLine('commandLine switches appended')

let bridge, server, SshStore, ProviderStore, SettingsStore
try {
  ({ bridge, server, SshStore, ProviderStore, SettingsStore, MCPStore, ExtensionStore, RemoteWorkspace } = require('./helpers.cjs'))
  logLine('helpers.cjs loaded')
} catch (e) {
  logLine('FATAL require helpers.cjs: ' + (e && e.stack ? e.stack : e))
  throw e
}

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name)
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback
}

/** 依次在 resources/、app 目录、上级目录找资源；找不到返回第一个候选并记日志。 */
function findResource(name) {
  const candidates = [
    path.join(process.resourcesPath || '', name),
    path.join(__dirname, name),
    path.join(__dirname, '..', name),
  ]
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) { logLine(`resource ${name} -> ${c}`); return c }
    } catch { /* ignore */ }
  }
  logLine(`resource ${name} NOT FOUND, tried: ${candidates.join(' | ')}`)
  return candidates[0]
}

let win = null
let serverInfo = null

/**
 * 中文菜单：Electron 默认菜单是英文（File / Edit / View / Window），
 * 独立版面向中文用户，这里换成本地化的一套，并去掉与产品无关的项。
 */
let appMenuTemplate = null

function buildMenu() {
  const devTools = { role: 'toggleDevTools', label: '开发者工具' }
  const template = [
    {
      label: '文件',
      submenu: [
        { label: '新建窗口', accelerator: 'CmdOrCtrl+Shift+N', click: () => { /* 单窗口 */ } },
        { type: 'separator' },
        { label: '关闭窗口', accelerator: 'CmdOrCtrl+W', click: () => { try { win?.close() } catch { /* ignore */ } } },
        { label: '退出', accelerator: 'CmdOrCtrl+Q', click: () => { app.quit() } },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '重新加载' },
        { role: 'forceReload', label: '强制重新加载' },
        devTools,
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' },
      ],
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: '缩放' },
        { label: '重新打开上次工作区', click: () => { try { win?.webContents.reload() } catch { /* ignore */ } } },
      ],
    },
  ]
  try {
    appMenuTemplate = template
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
    logLine('menu installed (zh)')
  } catch (e) { logLine('menu install failed: ' + e) }
}

async function boot() {
  logLine('boot() begin')

  const oc = findResource('opencode.exe')
  try { if (fs.existsSync(oc)) process.env.OPENCODE_BIN = oc } catch { /* ignore */ }

  const webDir = findResource('web')
  logLine('webDir=' + webDir + ' indexExists=' + (() => { try { return fs.existsSync(path.join(webDir, 'index.html')) } catch { return 'err' } })())

  // 恢复上次打开的工作区（用户选过目录后记住，避免每次启动都回到「文档」）
  const stateDir = path.join(app.getPath('userData'))
  const lastRootFile = path.join(stateDir, 'last-root.txt')
  let startRoot = arg('root', null)
  if (startRoot === null) {
    try {
      const saved = fs.readFileSync(lastRootFile, 'utf-8').trim()
      if (saved !== '' && fs.existsSync(saved)) { startRoot = saved; logLine('restored last root: ' + saved) }
    } catch { /* 首次运行没有记录 */ }
  }
  if (startRoot === null) startRoot = app.getPath('documents')

  // 内嵌模型配置：AI 后端启动时需要它（缺了会退化到空配置，模型不可用）
  let embeddedConfig = null
  const cfgPath = findResource('opencode.json')
  try {
    if (fs.existsSync(cfgPath)) {
      embeddedConfig = fs.readFileSync(cfgPath, 'utf-8')
      logLine('embeddedConfig loaded from ' + cfgPath + ' (' + embeddedConfig.length + ' bytes)')
    } else {
      logLine('embeddedConfig NOT FOUND at ' + cfgPath)
    }
  } catch (e) { logLine('embeddedConfig read failed: ' + e) }

  // 独立版自带 SSH 主机存储（不读系统 ~/.ssh/config）
  const sshStore = new SshStore(stateDir)
  const providerStore = new ProviderStore(stateDir)
  const settingsStore = new SettingsStore(stateDir)
  const mcpStore = new MCPStore(stateDir)
  const extensionStore = new ExtensionStore(stateDir)
  const remoteWorkspace = new RemoteWorkspace()

  const { api, state } = server.createApp({ root: path.resolve(startRoot), embeddedConfig, sshStore, providerStore, settingsStore, mcpStore, extensionStore, remoteWorkspace })
  logLine('createApp OK root=' + state.root)

  // 前端每次 project.open 成功后就记下来，供下次启动恢复
  const origOpen = api.routes.get('project.open')
  if (typeof origOpen === 'function') {
    api.routes.set('project.open', async (body) => {
      const value = await origOpen(body)
      try {
        if (value && typeof value.root === 'string' && value.root !== '') {
          fs.mkdirSync(stateDir, { recursive: true })
          fs.writeFileSync(lastRootFile, value.root, 'utf-8')
        }
      } catch { /* 记不住不影响打开 */ }
      return value
    })
  }
  logLine('project.open wrapped for last-root persistence')

  // 原生「选择目录」对话框：前端点「选择工作区 / 新建工作区」时通过
  // preload 暴露的 window.__pickDirectory 调用，经 IPC 回到这里。
  ipcMain.handle('codebuddy:pickDirectory', async () => {
    try {
      const result = await dialog.showOpenDialog(win ?? undefined, {
        title: '选择工作区目录',
        properties: ['openDirectory', 'createDirectory'],
      })
      if (result.canceled || result.filePaths.length === 0) return null
      return result.filePaths[0]
    } catch (e) {
      logLine('pickDirectory failed: ' + e)
      return null
    }
  })
  server.registerCoreRoutes(api, state)
  server.registerGitRoutes(api, state)
  server.registerOpencodeRoutes(api, state, bridge)
  logLine('routes registered')

  // Monaco / xterm 静态资产（前端硬编码 /gufa-code/asset/... 前缀）
  const vendorDir = findResource('vendor')

  serverInfo = await server.startServer({
    state, routes: api.routes, streams: api.streams,
    staticDir: webDir, vendorDir, port: 0,
  })
  logLine('startServer OK port=' + serverInfo.port)

  // 自检：静态页真的能取到，避免"窗口空白/白屏"变成无信息故障
  let pageOk = false
  try {
    const res = await fetch(`http://127.0.0.1:${serverInfo.port}/`)
    const body = await res.text()
    pageOk = res.status === 200 && body.length > 0
    logLine(`GET / -> ${res.status} len=${body.length} pageOk=${pageOk}`)
  } catch (e) { logLine('GET / failed: ' + e) }

  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600,
    backgroundColor: '#16181d',
    title: '码友',
    // 窗口/任务栏图标（ICO 由 scripts/make-icon.py 生成）
    icon: (() => {
      const p = findResource('icon.ico')
      try { return p !== null && fs.existsSync(p) ? p : undefined } catch { return undefined }
    })(),
    // 无边框：界面里有自己的标题栏（.gufa-titlebar，带 app-region:drag），
    // 系统标题栏会和它重复成两条。窗口控制按钮由界面绘制，走 IPC 调到主进程。
    frame: false,
    autoHideMenuBar: true,
    // 关键：不要用 show:false 等 ready-to-show——该事件在加载失败时永不触发，
    // 会让窗口一直隐藏，表现为"双击完全没反应"。先显示，再加载。
    show: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  })
  // 不让原生菜单占据窗口顶部（配合 autoHideMenuBar）
  // 按设置决定是否显示：默认隐藏，因为界面自带标题栏
  try {
    const showMenu = settingsStore?.get?.('advanced')?.showMenuBar === true
    if (showMenu) {
      win.setAutoHideMenuBar(false)
      win.setMenuBarVisibility(true)
    } else {
      win.setAutoHideMenuBar(true)
      win.setMenuBarVisibility(false)
      // 彻底移除（setMenuBarVisibility 在部分版本不移除布局）
      Menu.setApplicationMenu(null)
    }
  } catch { /* ignore */ }
  // 窗口边框/标题栏跟随应用主题，避免深色界面顶着一条白边
  try {
    const settingsTheme = settingsStore?.get?.('appearance')?.theme
    if (nativeTheme !== undefined) {
      nativeTheme.themeSource = settingsTheme === 'light' ? 'light' : 'dark'
    }
    win.setBackgroundColor('#16181d')
  } catch { /* ignore */ }
  logLine('BrowserWindow constructed, visible=' + win.isVisible())

  // 最大化/还原状态变化时通知界面，让它切换按钮图标
  try {
    const notifyState = () => {
      try {
        if (win !== null && !win.isDestroyed() && win.webContents !== null) {
          win.webContents.send('codebuddy:windowStateChanged', {
            maximized: win.isMaximized(),
            fullscreen: win.isFullScreen(),
          })
        }
      } catch { /* ignore */ }
    }
    win.on('maximize', notifyState)
    win.on('unmaximize', notifyState)
    win.on('enter-full-screen', notifyState)
    win.on('leave-full-screen', notifyState)
  } catch { /* ignore */ }

  // 双保险：无论 ready-to-show 是否触发，5 秒后都确保窗口可见
  const forceShow = setTimeout(() => {
    try { if (win && !win.isDestroyed() && !win.isVisible()) { win.show(); logLine('forceShow after timeout') } } catch (e) { logLine('forceShow failed ' + e) }
  }, 5000)

  win.once('ready-to-show', () => {
    logLine('ready-to-show')
    clearTimeout(forceShow)
    try { win.show(); win.focus(); logLine('shown+focused') } catch (e) { logLine('show failed ' + e) }
  })
  win.webContents.on('did-finish-load', () => logLine('did-finish-load'))
  win.webContents.on('did-fail-load', (_e, code, desc, url) => logLine(`did-fail-load ${code} ${desc} ${url}`))
  win.webContents.on('render-process-gone', (_e, d) => logLine('render-process-gone ' + JSON.stringify(d)))
  win.webContents.on('console-message', (_e, level, msg) => logLine(`renderer[${level}] ${msg}`))
  win.on('closed', () => { logLine('window closed'); win = null })

  // 摸鱼（全屏系统更新伪装）时的全屏切换 + 全局退出快捷键。
  // 全局注册 Ctrl+Alt+Q：即使焦点不在页面里也能退出，避免把用户困在全屏画面。
  // 窗口控制（无边框模式下界面自己画按钮）
  ipcMain.handle('codebuddy:windowControl', async (_event, action) => {
    try {
      if (win === null || win.isDestroyed()) return { ok: false, reason: 'no-window' }
      if (action === 'minimize') win.minimize()
      else if (action === 'maximize') {
        if (win.isMaximized()) win.unmaximize()
        else win.maximize()
      } else if (action === 'close') win.close()
      else return { ok: false, reason: 'unknown-action' }
      return { ok: true, maximized: win.isMaximized() }
    } catch (e) {
      return { ok: false, reason: String(e) }
    }
  })

  // 查询窗口状态（界面据此切换最大化/还原图标）
  ipcMain.handle('codebuddy:windowState', async () => {
    try {
      if (win === null || win.isDestroyed()) return { ok: false }
      return { ok: true, maximized: win.isMaximized(), fullscreen: win.isFullScreen() }
    } catch (e) {
      return { ok: false, reason: String(e) }
    }
  })

  // 主题切换时同步原生窗口外观（边框、标题栏、菜单）
  ipcMain.handle('codebuddy:setTheme', async (_event, theme) => {
    try {
      if (nativeTheme !== undefined) nativeTheme.themeSource = theme === 'light' ? 'light' : 'dark'
      if (win !== null && !win.isDestroyed()) {
        win.setBackgroundColor(theme === 'light' ? '#ffffff' : '#16181d')
      }
      return { ok: true, dark: nativeTheme?.shouldUseDarkColors === true }
    } catch (e) {
      return { ok: false, reason: String(e) }
    }
  })

  // 原生菜单栏显示/隐藏（默认隐藏，界面自带标题栏）
  ipcMain.handle('codebuddy:setMenuBar', async (_event, show) => {
    try {
      if (win === null || win.isDestroyed()) return { ok: false, reason: 'no-window' }
      const visible = show === true
      if (visible) {
        // 恢复：重建菜单并显示
        if (appMenuTemplate !== null) Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate))
        win.setAutoHideMenuBar(false)
        win.setMenuBarVisibility(true)
      } else {
        // 隐藏：直接移除应用菜单（setMenuBarVisibility 在部分版本不生效）
        Menu.setApplicationMenu(null)
        win.setMenuBarVisibility(false)
        win.setAutoHideMenuBar(true)
      }
      return { ok: true, visible }
    } catch (e) {
      return { ok: false, reason: String(e) }
    }
  })

  // 系统通知：前端在「回答完成 / 出错 / 需要授权」时调用。
  // 只有主进程能创建 Notification，渲染进程通过 preload 桥过来。
  ipcMain.handle('codebuddy:notify', async (_event, payload) => {
    try {
      if (Notification === undefined || !Notification.isSupported()) return { ok: false, reason: 'unsupported' }
      const title = typeof payload?.title === 'string' && payload.title !== '' ? payload.title : '码友'
      const body = typeof payload?.body === 'string' ? payload.body : ''
      const n = new Notification({
        title,
        body: body.slice(0, 240),
        silent: payload?.silent === true,
      })
      n.on('click', () => {
        try { if (win !== null && !win.isDestroyed()) { win.show(); win.focus() } } catch { /* ignore */ }
      })
      n.show()
      logLine(`notify: ${title} / ${body.slice(0, 60)}`)
      return { ok: true }
    } catch (e) {
      logLine('notify failed: ' + e)
      return { ok: false, reason: String(e) }
    }
  })

  // 设置页快捷键录入时，临时挂起全局快捷键，避免冲突
  ipcMain.handle('codebuddy:updateScreen', async (_event, open) => {
    try {
      if (open === true) {
        win?.setFullScreen(true)
        win?.setAlwaysOnTop(true, 'screen-saver')
        try {
          globalShortcut.register('Control+Alt+Q', () => {
            try { win?.webContents.send('codebuddy:updateScreenExit') } catch { /* ignore */ }
          })
        } catch { /* 注册失败就用页面内的监听 */ }
      } else {
        try { globalShortcut.unregister('Control+Alt+Q') } catch { /* ignore */ }
        win?.setAlwaysOnTop(false)
        win?.setFullScreen(false)
      }
    } catch (e) { logLine('updateScreen toggle failed: ' + e) }
    return { ok: true }
  })

  // 页面取不到时不要死等：给一个可读的内联错误页，而不是空白窗口
  if (!pageOk) {
    logLine('page not ok -> loading inline fallback page')
    const msg = JSON.stringify({ webDir, port: serverInfo.port })
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(
      `<html><body style="font-family:system-ui;background:#1e1e1e;color:#ddd;padding:40px">
       <h2>前端资源未加载成功</h2>
       <p>本地服务已启动，但静态目录没能提供页面。</p>
       <pre style="background:#111;padding:12px;border-radius:6px">${msg}</pre>
       <p>日志：${LOG_FILE}</p></body></html>`
    ))
    logLine('fallback page loaded')
    return
  }

  await win.loadURL(`http://127.0.0.1:${serverInfo.port}/`)
  logLine('loadURL resolved, visible=' + win.isVisible())
}

app.whenReady().then(() => {
  logLine('app ready')
  buildMenu()
  return boot()
}).catch((e) => {
  const detail = e && e.stack ? e.stack : String(e)
  logLine('BOOT FAILED: ' + detail)
  try { dialog.showErrorBox('码友启动失败', detail + '\n\n日志：' + LOG_FILE) } catch { /* ignore */ }
  app.quit()
})

app.on('window-all-closed', () => {
  try { if (serverInfo && serverInfo.server) serverInfo.server.close() } catch { /* ignore */ }
  app.quit()
})

process.on('uncaughtException', (e) => {
  logLine('uncaughtException: ' + (e && e.stack ? e.stack : e))
})
process.on('unhandledRejection', (e) => {
  logLine('unhandledRejection: ' + (e && e.stack ? e.stack : e))
})
