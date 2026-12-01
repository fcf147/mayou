/**
 * 独立版 host：为 IDE 前端提供本地 HTTP API。
 *
 * 与 DSH 插件版的区别：不依赖 DSH 的 router/ctx，自己起一个 http server，
 * 路由约定沿用 /gufa-code/api/<method>，响应 { ok, value } / { ok:false, error }。
 *
 * 模块：
 *   - fs：读目录、读/写文件
 *   - project：工作区根目录
 *   - git：状态、diff、提交
 *   - opencode：info / stream / permission
 */
import { createServer } from 'node:http'
import { readFile, writeFile, readdir, stat, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve, relative, sep } from 'node:path'
import { spawn } from 'node:child_process'

import { registerFsRoutes } from './routes-fs.js'
import { registerProviderRoutes } from './routes-providers.js'
import { registerSettingsRoutes } from './routes-settings.js'
import { registerMcpRoutes } from './routes-mcp.js'
import { registerExtensionRoutes } from './routes-extensions.js'
import { registerRemoteRoutes } from './routes-remote.js'
import {
  registerProjectRoutes,
  registerGitRoutes2,
  registerTerminalRoutes,
  registerMiscRoutes,
  registerChatRoutes,
} from './routes-rest.js'

/* ── 全局状态 ──────────────────────────────────────────────────────────── */

export function createApp(options = {}) {
  const state = {
    root: options.root ?? process.cwd(),
    approvals: new Map(),
    embeddedConfig: options.embeddedConfig ?? null,
    terminals: new Map(),
    trash: new Map(),
    tickets: new Map(),
    sshSessions: new Map(),
    // 独立版自带 SSH 主机存储，不读系统 ~/.ssh/config
    sshStore: options.sshStore ?? null,
    providerStore: options.providerStore ?? null,
    settingsStore: options.settingsStore ?? null,
    mcpStore: options.mcpStore ?? null,
    extensionStore: options.extensionStore ?? null,
    remoteWorkspace: options.remoteWorkspace ?? null,
  }

  const routes = new Map()
  const streams = new Map()

  const api = {
    method: (name, fn) => routes.set(name, fn),
    stream: (name, fn) => streams.set(name, fn),
    routes,
    streams,
    state,
  }

  return { api, state }
}

/* ── 安全路径解析 ──────────────────────────────────────────────────────── */

/** 把请求路径限制在工作区根目录内，拒绝 ../ 越界。 */
function safeJoin(root, target) {
  const abs = resolve(root, target)
  const rel = relative(root, abs)
  if (rel.startsWith('..') || (rel !== '' && rel.split(sep)[0] === '..')) {
    throw new Error('路径越界：' + target)
  }
  return abs
}

/* ── 路由注册 ──────────────────────────────────────────────────────────── */

export function registerCoreRoutes(api, state) {
  const { method } = api

  // 旧的自造接口保留（浏览器版调试可能还在用）
  method('project.info', async () => ({
    root: state.root,
    name: state.root.split(/[\\/]/).pop() ?? state.root,
  }))

  method('project.setRoot', async (body) => {
    const next = typeof body?.root === 'string' ? body.root : ''
    if (next === '' || !existsSync(next)) throw new Error('目录不存在：' + next)
    state.root = resolve(next)
    return { root: state.root }
  })

  // ── 前端实际契约（client.js 的 G.api 方法名）──
  registerProjectRoutes(api, state)
  registerFsRoutes(api, state)
  registerMiscRoutes(api, state)
  registerTerminalRoutes(api, state)
  registerProviderRoutes(api, state)
  registerSettingsRoutes(api, state)
  registerMcpRoutes(api, state)
  registerExtensionRoutes(api, state)
  registerRemoteRoutes(api, state)
}

/* ── git ───────────────────────────────────────────────────────────────── */

function run(cmd, args, cwd) {
  return new Promise((resolvePromise) => {
    const child = spawn(cmd, args, { cwd, windowsHide: true })
    let out = ''
    let err = ''
    child.stdout.on('data', (d) => { out += d })
    child.stderr.on('data', (d) => { err += d })
    child.on('error', () => resolvePromise({ code: -1, out: '', err: 'spawn failed' }))
    child.on('close', (code) => resolvePromise({ code, out, err }))
  })
}

export function registerGitRoutes(api, state) {
  registerGitRoutes2(api, state)
}

/* ── 模型显示名 ────────────────────────────────────────────────────────── */

/** 把用户选中的模型写进配置文本。 */
function applySelectedModel(state) {
  const raw = state?.embeddedConfig
  const selected = state?.currentModel
  if (typeof selected !== 'string' || selected === '') return raw
  if (typeof raw !== 'string' || raw === '') return raw
  try {
    const cfg = JSON.parse(raw)
    if (cfg.model === selected) return raw
    cfg.model = selected
    if (typeof cfg.small_model === 'string') cfg.small_model = selected
    return JSON.stringify(cfg, null, 2)
  } catch {
    return raw
  }
}

/** 从内嵌配置里取出模型显示名（界面只展示模型，不暴露后端品牌）。 */
function readModelNameFrom(state) {
  return describeModels(state).currentName
}

/**
 * 解析配置里所有可用模型。
 * 返回 { current, currentName, models: [{ id, name, provider }] }
 */
function describeModels(state) {
  const raw = state?.embeddedConfig
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { current: 'default', currentName: 'default', models: [] }
  }
  try {
    const cfg = JSON.parse(raw)
    const modelId = typeof cfg.model === 'string' ? cfg.model : ''
    const models = []
    const providers = cfg.providers !== null && typeof cfg.providers === 'object' ? cfg.providers : {}
    for (const [providerKey, entry] of Object.entries(providers)) {
      const entries = entry?.models
      if (entries === null || typeof entries !== 'object') continue
      for (const [key, info] of Object.entries(entries)) {
        models.push({
          id: `${providerKey}/${key}`,
          name: typeof info?.name === 'string' && info.name !== '' ? info.name : key,
          provider: providerKey,
        })
      }
    }
    if (models.length === 0 && modelId !== '') {
      models.push({ id: modelId, name: modelId, provider: '' })
    }
    const current = typeof state.currentModel === 'string' && state.currentModel !== ''
      ? state.currentModel
      : modelId
    const matched = models.find((m) => m.id === current)
    return {
      current,
      currentName: matched?.name ?? (models[0]?.name ?? 'default'),
      models,
    }
  } catch {
    return { current: 'default', currentName: 'default', models: [] }
  }
}

/* ── opencode ──────────────────────────────────────────────────────────── */

export function registerOpencodeRoutes(api, state, bridge) {
  const { method, stream } = api

  // chat.* 是前端 AI 面板真正调用的入口，转给同一个 opencode 后端
  registerChatRoutes(api, state, bridge)
  method('opencode.info', async () => {
    const found = bridge.findOpencodeBin()
    // 与 chat.info 保持一致的契约：都要返回 contextLimit，否则前端拿不到上限
    const store = state.providerStore
    const providerId = store === null || store === undefined ? null : store.currentProvider()
    const cfg = store === null || store === undefined ? null : store.resolve(providerId)
    const modelId = store === null || store === undefined ? null : (store.currentModel() ?? (cfg?.models?.[0] ?? null))
    const contextLimit = (cfg !== null && modelId !== null) ? Number(cfg?.modelLimits?.[modelId] ?? 0) : 0
    if (store !== null && store !== undefined) {
      return {
        ready: found !== null,
        provider: cfg?.name ?? '',
        providerId,
        model: modelId,
        modelId,
        models: (cfg?.models ?? []).map((m) => ({ id: m, name: m, provider: providerId })),
        contextLimit,
      }
    }
    const info = describeModels(state)
    return {
      ready: found !== null,
      provider: '',
      model: info.currentName,
      modelId: info.current,
      models: info.models,
      contextLimit: 0,
    }
  })



  method('opencode.permission', async (body) => {
    const id = Number(body?.requestId)
    const decision = typeof body?.decision === 'string' ? body.decision : 'reject'
    const pending = state.approvals.get(id)
    if (pending === undefined) return { ok: false, error: '审批已超时或不存在' }
    clearTimeout(pending.timer)
    state.approvals.delete(id)
    pending.resolve(decision === 'once' || decision === 'always' ? decision : 'reject')
    return { ok: true }
  })

  stream('opencode.stream', async (body, { send, close, signal }) => {
    const found = bridge.findOpencodeBin()
    if (found === null) {
      send({ type: 'error', message: '未找到 AI 运行时', code: 'NO_OPENCODE_BIN' })
      close()
      return
    }

    const messages = Array.isArray(body?.messages) ? body.messages : []
    const lastUser = [...messages].reverse().find((m) => m?.role === 'user')
    const prompt = typeof lastUser?.content === 'string' ? lastUser.content : ''
    if (prompt.trim() === '') {
      send({ type: 'error', message: '请输入问题。', code: 'EMPTY_PROMPT' })
      close()
      return
    }

    const ctxSel = body?.context ?? {}
    const prefix = typeof ctxSel.selection === 'string' && ctxSel.selection !== ''
      ? `参考代码（${ctxSel.selectionPath ?? ''}）：\n${ctxSel.selection}\n\n`
      : typeof ctxSel.content === 'string' && ctxSel.content !== ''
        ? `当前文件（${ctxSel.path ?? ''}）：\n${ctxSel.content}\n\n`
        : ''

    try {
      await bridge.runOpencodePrompt({
        bin: found.bin,
        prefixArgs: found.prefixArgs,
        cwd: typeof ctxSel.root === 'string' && ctxSel.root !== '' ? ctxSel.root : state.root,
        prompt: `${prefix}${prompt}`,
        signal,
        embeddedConfig: state.embeddedConfig,
        onFrame: (frame) => send(frame),
        onPermission: (req) => new Promise((resolveDecision) => {
          const requestId = req.id
          const toolCall = req.toolCall ?? {}
          const diff = Array.isArray(toolCall.content)
            ? toolCall.content.filter((c) => c?.type === 'diff')
            : []
          send({
            type: 'permission_request',
            requestId,
            tool: String(toolCall.name ?? ''),
            title: String(toolCall.title ?? ''),
            diff,
            options: Array.isArray(req.options) ? req.options.map((o) => String(o?.optionId ?? '')) : [],
          })
          const timer = setTimeout(() => {
            if (state.approvals.has(requestId)) {
              state.approvals.delete(requestId)
              resolveDecision('reject')
            }
          }, 60_000)
          state.approvals.set(requestId, { resolve: resolveDecision, timer })
        }),
      })
    } catch (error) {
      send({ type: 'error', message: `AI 请求失败：${error?.message ?? error}`, code: 'OPENCODE_ERROR' })
    } finally {
      close()
    }
  })
}

/* ── HTTP 服务 ─────────────────────────────────────────────────────────── */

export function startServer({ state, routes, streams, staticDir, assets, port = 0, vendorDir }) {
  // vendor 目录：Monaco / xterm 静态资产根目录（默认取 staticDir 的上一级）
  const vendorRoot = vendorDir ?? join(dirname(staticDir ?? '.'), 'vendor')
  /** 从内嵌资源读（单一 exe），否则读磁盘。 */
  const embedded = assets instanceof Map ? assets : null
  const readAsset = async (rel) => {
    if (embedded !== null) {
      const key = rel.replace(/^\/+/, '').replace(/\\/g, '/')
      if (embedded.has(key)) {
        const value = embedded.get(key)
        // 内嵌文本是字符串，转成 Buffer 以保持响应一致。
        return { data: typeof value === 'string' ? Buffer.from(value) : value, key }
      }
      return null
    }
    const file = join(staticDir, rel)
    const s = await stat(file)
    if (!s.isFile()) return null
    return { data: await readFile(file), key: file }
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const path = url.pathname

    // CORS：Electron/本地页面同源也允许，方便调试
    res.setHeader('access-control-allow-origin', '*')
    res.setHeader('access-control-allow-headers', 'content-type')
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return }

    // ── 静态资产：/gufa-code/asset/<prefix>/<path>（Monaco / xterm）──
    // 前端硬编码了这个前缀，必须原样提供，否则编辑器渲染不出来。
    if (path.startsWith('/gufa-code/asset/')) {
      const rest = decodeURIComponent(path.slice('/gufa-code/asset/'.length))
      const slash = rest.indexOf('/')
      const prefix = slash < 0 ? rest : rest.slice(0, slash)
      const sub = slash < 0 ? '' : rest.slice(slash + 1)

      const roots = {
        monaco: join(vendorRoot, 'monaco', 'vs'),
        xterm: join(vendorRoot, 'xterm'),
      }
      const baseDir = roots[prefix]
      if (baseDir === undefined) {
        res.writeHead(404, { 'content-type': 'text/plain' })
        res.end('unknown asset prefix: ' + prefix)
        return
      }
      // 防目录穿越
      const abs = resolve(baseDir, sub)
      const relCheck = relative(baseDir, abs)
      if (relCheck.startsWith('..') || relCheck.split(sep)[0] === '..') {
        res.writeHead(403, { 'content-type': 'text/plain' })
        res.end('forbidden')
        return
      }
      try {
        const info = await stat(abs)
        if (!info.isFile()) throw new Error('not a file')
        const ext = abs.split('.').pop()?.toLowerCase() ?? ''
        const types = {
          js: 'text/javascript; charset=utf-8',
          mjs: 'text/javascript; charset=utf-8',
          css: 'text/css; charset=utf-8',
          json: 'application/json; charset=utf-8',
          map: 'application/json; charset=utf-8',
          html: 'text/html; charset=utf-8',
          svg: 'image/svg+xml',
          png: 'image/png',
          ttf: 'font/ttf',
          woff: 'font/woff',
          woff2: 'font/woff2',
        }
        res.writeHead(200, {
          'content-type': types[ext] ?? 'application/octet-stream',
          'content-length': String(info.size),
          'cache-control': 'public, max-age=3600',
        })
        res.end(await readFile(abs))
      } catch {
        res.writeHead(404, { 'content-type': 'text/plain' })
        res.end('asset not found: ' + rest)
      }
      return
    }

    // ── 终端输出流：GET /gufa-code/terminal-stream?ticket=..&root=..&id=..&since=.. ──
    // 前端 xterm 靠这条 SSE 拿输出；不实现的话终端会一直空白。
    if (path === '/gufa-code/terminal-stream') {
      const url2 = new URL(req.url ?? '/', 'http://local')
      const ticket = url2.searchParams.get('ticket') ?? ''
      const id = url2.searchParams.get('id') ?? ''
      const since = Number(url2.searchParams.get('since') ?? '0')

      // ticket 校验（签过且未过期；带 id 时要求对得上）
      const rec = state.tickets?.get(ticket)
      if (rec === undefined || (rec.id !== '' && rec.id !== id)) {
        res.writeHead(403, { 'content-type': 'text/plain' })
        res.end('invalid ticket')
        return
      }

      const term = state.terminals?.get(id)
      if (term === undefined) {
        res.writeHead(404, { 'content-type': 'text/plain' })
        res.end('terminal not found')
        return
      }

      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      })

      let closed = false
      const emit = (obj) => {
        if (closed) return
        try { res.write(`data: ${JSON.stringify(obj)}\n\n`) } catch { closed = true }
      }

      emit({ type: 'ready' })

      // 先补发 since 之后的积压输出（断线重连 / 首次打开都能拿到历史）
      let cursor = Number.isFinite(since) && since > 0 ? since : 0
      if (term.buffer.length > cursor) {
        emit({ type: 'output', data: term.buffer.slice(cursor), offset: cursor, replay: true })
        cursor = term.buffer.length
      }

      // 之后增量推送
      term.subscribers ??= new Set()
      const push = (chunk) => {
        if (closed) return
        const offset = cursor
        cursor += chunk.length
        emit({ type: 'output', data: chunk, offset })
      }
      term.subscribers.add(push)

      // 心跳，避免中间层断开空闲连接
      const beat = setInterval(() => {
        if (closed) return
        try { res.write(': ping\n\n') } catch { closed = true }
      }, 15000)

      const cleanup = () => {
        if (closed) return
        closed = true
        clearInterval(beat)
        term.subscribers?.delete(push)
        try { res.end() } catch { /* ignore */ }
      }
      req.on('close', cleanup)
      req.on('aborted', cleanup)
      return
    }

    // ── API ──
    if (path.startsWith('/api/')) {
      const name = path.slice(5)
      let body = {}
      if (req.method === 'POST') {
        let raw = ''
        for await (const chunk of req) raw += chunk
        try { body = raw === '' ? {} : JSON.parse(raw) } catch { body = {} }
      }

      // SSE
      const streamFn = streams.get(name)
      if (streamFn !== undefined) {
        res.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
        })
        let closed = false
        const send = (frame) => {
          if (closed) return
          try { res.write(`data: ${JSON.stringify(frame)}\n\n`) } catch { closed = true }
        }
        const close = () => {
          if (closed) return
          closed = true
          try { res.end() } catch { /* 忽略 */ }
        }
        req.on('close', close)
        try { await streamFn(body, { send, close, signal: undefined }) }
        catch { close() }
        return
      }

      // 普通方法
      const fn = routes.get(name)
      if (fn === undefined) {
        res.writeHead(404, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: { code: 'NOT_FOUND', message: name } }))
        return
      }
      try {
        const value = await fn(body)
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, value }))
      } catch (error) {
        res.writeHead(200, { 'content-type': 'application/json' })
        // 把业务码透传给前端（前端会按 error.code 分支处理，例如 revision-conflict）
        res.end(JSON.stringify({
          ok: false,
          error: {
            code: typeof error?.code === 'string' && error.code !== '' ? error.code : 'ERROR',
            message: String(error?.message ?? error),
          },
        }))
      }
      return
    }

    // ── 静态文件 ──
    const rel = path === '/' ? 'index.html' : path.replace(/^\/+/, '')
    try {
      const asset = await readAsset(rel)
      if (asset === null) throw new Error('not found')
      const ext = asset.key.split('.').pop()?.toLowerCase()
      const types = {
        html: 'text/html; charset=utf-8',
        js: 'text/javascript; charset=utf-8',
        css: 'text/css; charset=utf-8',
        json: 'application/json; charset=utf-8',
        svg: 'image/svg+xml',
        png: 'image/png',
        jpg: 'image/jpeg',
        woff2: 'font/woff2',
        ttf: 'font/ttf',
      }
      res.writeHead(200, { 'content-type': types[ext] ?? 'application/octet-stream' })
      res.end(asset.data)
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('404')
    }
  })

  return new Promise((resolvePromise, rejectPromise) => {
    const requested = port
    let attempts = 0
    const maxAttempts = 20

    const tryListen = (p) => {
      const onError = (err) => {
        // 端口被占用：默认端口自动向上找；显式指定的端口也容错，避免双击就崩。
        if (err?.code === 'EADDRINUSE' && attempts < maxAttempts) {
          attempts += 1
          server.removeListener('error', onError)
          tryListen(requested === 0 ? 0 : p + 1)
          return
        }
        rejectPromise(err)
      }
      server.once('error', onError)
      server.listen(p, '127.0.0.1', () => {
        server.removeListener('error', onError)
        resolvePromise({ server, port: server.address().port })
      })
    }
    tryListen(requested)
  })
}
