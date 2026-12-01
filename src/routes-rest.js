/**
 * project / workspaces / git / terminal / chat / dev / float 路由。
 *
 * 全部对齐 dsh-gufa-code client.js 的真实调用契约（参数名与返回字段）。
 */
import { readFile, writeFile, readdir, stat, mkdir, rm } from 'node:fs/promises'
import { existsSync, statSync, readFileSync } from 'node:fs'
import { dirname, join, resolve, relative, sep, basename } from 'node:path'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'

import { toNativePath } from './routes-fs.js'
import { SshSession } from './ssh.js'

/**
 * 应用版本号：唯一来源是 app/package.json 的 version。
 * 读不到时退回一个占位值，避免界面显示空白。
 */
function readAppVersion() {
  try {
    // 打包后 routes-rest.js 在 resources/app 里，package.json 与它同级
    const here = dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
    for (const candidate of [join(here, '..', 'package.json'), join(here, 'package.json')]) {
      if (!existsSync(candidate)) continue
      const pkg = JSON.parse(readFileSync(candidate, 'utf-8'))
      if (typeof pkg?.version === 'string' && pkg.version !== '') return pkg.version
    }
  } catch { /* ignore */ }
  return '0.0.0'
}

const APP_VERSION = readAppVersion()

/**
 * 从内嵌配置里解析出「可用模型清单」。
 * 返回 { current, models: [{ id, name, provider }] }
 */
function listModels(state) {
  const raw = state.embeddedConfig
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { current: 'default', models: [] }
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
          // 完整 id 形如 kilo/kilo-auto/free
          id: `${providerKey}/${key}`,
          name: typeof info?.name === 'string' && info.name !== '' ? info.name : key,
          provider: providerKey,
        })
      }
    }
    // 兜底：配置里只有 model 没列 models 时，至少给出当前这一个
    if (models.length === 0 && modelId !== '') {
      models.push({ id: modelId, name: modelId, provider: '' })
    }
    // 当前模型：优先用运行时覆盖值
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
    return { current: 'default', models: [] }
  }
}

/**
 * 根据「当前选中的服务商」生成一份 opencode 配置文本。
 *
 * 与原来写死 kilo 的区别：服务商、baseURL、apiKey、模型都由用户配置驱动。
 * 未配置任何服务商时回落到内置的 opencode 免费通道。
 */
function buildConfigFromProvider(state, temperature) {
  const store = state.providerStore
  if (store === null || store === undefined) return state.embeddedConfig

  const providerId = store.currentProvider()
  const cfg = store.resolve(providerId)
  if (cfg === null || cfg.baseURL === '') return state.embeddedConfig

  const modelId = store.currentModel() ?? (cfg.models[0] ?? '')
  // opencode 官方通道的 model 名不带 provider 前缀，其它服务商需要 provider/model
  const fullModel = providerId === 'opencode' ? modelId : `${providerId}/${modelId}`

  // 温度：来自设置（请求级覆盖优先，其次用户设置，最后不写）
  const temp = Number(temperature ?? state.settingsStore?.get?.('ai')?.temperature)
  const hasTemp = Number.isFinite(temp) && temp >= 0

  const config = {
    $schema: 'https://opencode.ai/config.json',
    model: fullModel,
    small_model: fullModel,
    ...(hasTemp ? { temperature: temp } : {}),
    providers: {
      [providerId]: {
        name: cfg.name,
        package: cfg.package,
        settings: {
          baseURL: cfg.baseURL,
          ...(cfg.apiKey !== '' ? { apiKey: cfg.apiKey } : {}),
          ...(hasTemp ? { temperature: temp } : {}),
        },
        models: cfg.models.reduce((acc, m) => {
          acc[m] = { name: m, ...(hasTemp ? { options: { temperature: temp } } : {}) }
          return acc
        }, {}),
      },
    },
  }
  // MCP 服务器：按 opencode 原生格式注入（实测 opencode mcp add 生成的格式）
  try {
    const mcp = state.mcpStore?.toOpenCodeConfig?.()
    if (mcp !== null && mcp !== undefined) config.mcp = mcp
  } catch { /* ignore */ }
  return JSON.stringify(config, null, 2)
}

/* ── chat：把 G.stream('chat.stream') 接到 opencode 后端 ────────────────── */

/**
 * 从内嵌配置里读出「模型显示名」，供界面展示。
 * 界面上不该出现后端品牌，所以只取模型名；优先级：
 *   providers.<x>.models.<model>.name  >  model 字段本身
 */
function readModelName(state) {
  const raw = state.embeddedConfig
  if (typeof raw !== 'string' || raw.trim() === '') return 'default'
  try {
    const cfg = JSON.parse(raw)
    const modelId = typeof cfg.model === 'string' ? cfg.model : ''
    // 去掉 provider 前缀（kilo/kilo-auto/free -> kilo-auto/free）
    const bare = modelId.includes('/') ? modelId.slice(modelId.indexOf('/') + 1) : modelId

    // 在 providers 里找匹配的 name
    const providers = cfg.providers !== null && typeof cfg.providers === 'object' ? cfg.providers : {}
    for (const entry of Object.values(providers)) {
      const models = entry?.models
      if (models === null || typeof models !== 'object') continue
      for (const [key, info] of Object.entries(models)) {
        if (key === bare || key === modelId || `${modelId}`.endsWith(key)) {
          if (typeof info?.name === 'string' && info.name !== '') return info.name
        }
      }
    }
    if (bare !== '') return bare
    return 'default'
  } catch {
    return 'default'
  }
}

export function registerChatRoutes(api, state, bridge) {
  const { method, stream } = api

  /** G.api('chat.info') → { provider, model, ready } */
  method('chat.info', async () => {
    const found = bridge.findOpencodeBin()
    const store = state.providerStore
    if (store === null || store === undefined) {
      return { provider: '', model: 'default', modelId: '', models: [], ready: found !== null }
    }
    const providerId = store.currentProvider()
    const cfg = store.resolve(providerId)
    const models = (cfg?.models ?? []).map((m) => ({ id: m, name: m, provider: providerId }))
    const currentModel = store.currentModel() ?? (cfg?.models[0] ?? '')
    // 当前模型的真实上下文上限（来自服务商 /models，按服务商独立）
    const contextLimit = cfg?.modelLimits?.[currentModel] ?? 0
    return {
      provider: cfg?.name ?? '',
      providerId,
      model: currentModel,
      modelId: currentModel,
      models,
      contextLimit,
      ready: found !== null,
    }
  })



  /**
   * G.stream('chat.stream', { messages, context })
   * 事件契约：{type:'thinking'} / {type:'delta', text} / {type:'done'} / {type:'error', message}
   */
  stream('chat.stream', async (body, { send, close }) => {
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
        prefixArgs: found.prefixArgs ?? [],
        cwd: state.root,
        prompt: prefix + prompt,
        // 若用户切换过模型，把 model 字段改写后再交给后端
        embeddedConfig: buildConfigFromProvider(state, body?.temperature),
        mcpServers: typeof state.mcpStore?.toACPServers === 'function' ? state.mcpStore.toACPServers() : [],
        onFrame: (frame) => {
          if (frame.type === 'thinking') send({ type: 'thinking' })
          else if (frame.type === 'delta') send({ type: 'delta', text: frame.text })
          else if (frame.type === 'usage') send({ type: 'usage', usage: frame.usage })
          else if (frame.type === 'error') send({ type: 'error', message: frame.message })
          else if (frame.type === 'file_edit') {
            // AI 改完文件：把 oldText/newText 推给前端展示「已改文件」卡片
            send({ type: 'file_edit', path: frame.path, oldText: frame.oldText, newText: frame.newText, tool: frame.tool })
          }
          else if (frame.type === 'tool_status') {
            // 工具执行进度
            send({ type: 'tool_status', callId: frame.callId, name: frame.name, status: frame.status })
          }
        },
        // 审批：推送 permission_request 给前端，等 opencode.permission 决策。
        // 之前硬编码 'reject'，导致 AI 工具调用永远无法执行、审批弹窗从不出现。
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
            title: '',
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
      send({ type: 'done' })
    } catch (error) {
      send({ type: 'error', message: String(error?.message ?? error), code: 'CHAT_FAIL' })
    }
    close()
  })
}

/* ── 公共 ──────────────────────────────────────────────────────────────── */

function httpError(status, message, code) {
  const e = new Error(message)
  e.status = status
  e.code = code ?? 'ERROR'
  return e
}

function runCmd(cmd, args, cwd) {
  return new Promise((done) => {
    let child
    try {
      child = spawn(cmd, args, { cwd, windowsHide: true })
    } catch {
      done({ code: -1, out: '', err: 'spawn failed' })
      return
    }
    let out = ''
    let err = ''
    child.stdout?.on('data', (d) => { out += d })
    child.stderr?.on('data', (d) => { err += d })
    child.on('error', () => done({ code: -1, out: '', err: 'spawn failed' }))
    child.on('close', (code) => done({ code, out, err }))
  })
}

const toPosix = (p) => p.split(sep).join('/')

/* ── project / workspaces ──────────────────────────────────────────────── */

export function registerProjectRoutes({ method }, state) {
  /** 打开工作区：前端只取 root。 */
  method('project.open', async (body) => {
    const p = typeof body?.path === 'string' ? body.path : ''
    if (p === '') throw httpError(400, '缺少 path', 'BAD_INPUT')
    const abs = resolve(toNativePath(p))
    if (!existsSync(abs)) throw httpError(404, '目录不存在：' + p, 'ENOENT')
    const st = await stat(abs)
    if (!st.isDirectory()) throw httpError(400, '不是目录：' + p, 'ENOTDIR')
    state.root = abs
    // 记住最近打开过的工作区，供 workspaces.list 使用
    const recents = (state.recentRoots ?? []).filter((x) => resolve(x) !== abs)
    recents.unshift(abs)
    state.recentRoots = recents.slice(0, 12)

    // 前端用 project.isGit 决定状态栏显示分支还是「非 Git 仓库」
    const probe = await runCmd('git', ['rev-parse', '--is-inside-work-tree'], abs)
    const isGit = probe.code === 0 && probe.out.trim() === 'true'

    return { root: toPosix(abs), name: basename(abs), isGit }
  })

  /** 新建工作区（父目录下建子目录）。 */
  method('project.create', async (body) => {
    const parent = typeof body?.parent === 'string' ? body.parent : ''
    const name = typeof body?.name === 'string' ? body.name : ''
    if (parent === '' || name === '') throw httpError(400, '缺少 parent 或 name', 'BAD_INPUT')
    if (/[\\/:*?"<>|]/.test(name)) throw httpError(400, '名称不能包含 \\ / : * ? " < > |', 'BAD_NAME')
    const abs = resolve(parent, name)
    if (existsSync(abs)) throw httpError(409, '已存在：' + abs, 'EEXIST')
    await mkdir(abs, { recursive: true })
    state.root = abs
    const probe = await runCmd('git', ['rev-parse', '--is-inside-work-tree'], abs)
    const isGit = probe.code === 0 && probe.out.trim() === 'true'
    return { root: toPosix(abs), name, isGit }
  })

  /**
   * 工作区列表：前端靠它恢复最近项目 / 展示可选工作区。
   * 独立版语义：当前 root + 最近打开过的目录 + 常见开发目录，方便直接点选。
   */
  method('workspaces.list', async () => {
    const list = []
    const seen = new Set()
    const push = (p, id, name) => {
      if (typeof p !== 'string' || p === '') return
      let abs
      try { abs = resolve(p) } catch { return }
      const key = process.platform === 'win32' ? abs.toLowerCase() : abs
      if (seen.has(key)) return
      try { if (!existsSync(abs) || !statSync(abs).isDirectory()) return } catch { return }
      seen.add(key)
      list.push({
        id,
        name: name ?? basename(abs),
        path: toPosix(abs),
        current: abs === resolve(state.root),
      })
    }

    push(state.root, 'current')
    for (const p of state.recentRoots ?? []) push(p, `recent:${p}`)

    // 常见开发目录：存在就列出来，方便首次使用时直接点选
    const home = homedir()
    for (const d of [
      join(home, 'Desktop'), join(home, 'Documents'),
      join(home, 'Projects'), join(home, 'projects'),
      join(home, 'code'), join(home, 'Code'),
      join(home, 'workspace'), join(home, 'src'),
      join(home, 'Desktop', 'projects'), join(home, 'Desktop', 'code'),
    ]) push(d, `common:${d}`)

    // 常见盘符根目录下的项目文件夹（Windows）：D:\Desktop 之类
    if (process.platform === 'win32') {
      for (const drive of ['C:', 'D:', 'E:']) {
        for (const sub of ['Desktop', 'Projects', 'projects', 'code', 'workspace']) {
          push(`${drive}\\${sub}`, `drive:${drive}\\${sub}`)
        }
      }
    }

    return { workspaces: list }
  })

  /** 某工作区下的会话列表：独立版无 DSH 会话，返回空数组让前端走内置对话。 */
  method('workspaces.sessions', async () => ({ sessions: [] }))
}

/* ── git ───────────────────────────────────────────────────────────────── */

export function registerGitRoutes2({ method }, state) {
  const root = () => state.root

  const git = (args, cwd) => runCmd('git', args, cwd ?? root())

  const ensureRepo = async (cwd) => {
    const r = await git(['rev-parse', '--is-inside-work-tree'], cwd)
    return r.code === 0 && r.out.trim() === 'true'
  }

  method('git.repos', async (body) => {
    const base = typeof body?.root === 'string' ? resolve(body.root) : root()
    // 简单实现：只看 base 本身是不是 git 仓库；多仓库留给后续
    const r = await git(['rev-parse', '--is-inside-work-tree'], base)
    if (r.code !== 0) return { repos: [] }
    return { repos: [{ path: '', name: basename(base), current: true }] }
  })

  /**
   * 状态：前端读 gitStatus.changes / .branch / .ahead / .behind。
   * （字段名必须是 changes，不是 files —— 否则状态栏一直显示「非 Git 仓库」）
   */
  method('git.status', async (body) => {
    const base = typeof body?.root === 'string' ? resolve(toNativePath(body.root)) : root()
    if (!(await ensureRepo(base))) {
      return { isGit: false, changes: [], files: [], branch: null, ahead: 0, behind: 0 }
    }
    const [st, br, ab] = await Promise.all([
      git(['status', '--porcelain=v1', '-z'], base),
      git(['rev-parse', '--abbrev-ref', 'HEAD'], base),
      git(['rev-list', '--left-right', '--count', '@{upstream}...HEAD'], base),
    ])
    if (st.code !== 0) return { isGit: false, changes: [], files: [], branch: null, ahead: 0, behind: 0 }

    const changes = []
    // -z 用 \0 分隔，避免文件名含空格时解析错
    for (const chunk of st.out.split('\0')) {
      if (chunk === '') continue
      const x = chunk[0]
      const y = chunk[1]
      const p = chunk.slice(3)
      if (p === '') continue
      changes.push({
        path: p,
        status: (x.trim() + y.trim()) || '??',
        staged: x !== ' ' && x !== '?' && x !== '',
        unstaged: y !== ' ' && y !== '',
        index: x,
        worktree: y,
      })
    }

    // ahead/behind：有 upstream 才有意义
    let ahead = 0
    let behind = 0
    if (ab.code === 0) {
      const parts = ab.out.trim().split(/\s+/)
      behind = Number(parts[0] ?? 0) || 0
      ahead = Number(parts[1] ?? 0) || 0
    }

    const branch = br.code === 0 ? br.out.trim() : null
    // files 保留旧字段名，兼容可能的其它调用点
    return { isGit: true, changes, files: changes, branch, ahead, behind }
  })

  method('git.diff', async (body) => {
    const p = typeof body?.path === 'string' ? body.path : ''
    const staged = body?.staged === true
    const args = ['diff', '--no-color']
    if (staged) args.push('--cached')
    if (p !== '') args.push('--', p)
    const r = await git(args)
    return { diff: r.out }
  })

  method('git.stage', async (body) => {
    const paths = Array.isArray(body?.paths) ? body.paths : []
    if (paths.length === 0) return { ok: true, staged: [] }
    const r = await git(['add', '--', ...paths])
    if (r.code !== 0) throw httpError(500, r.err || 'git add 失败', 'GIT_FAIL')
    return { ok: true, staged: paths }
  })

  method('git.unstage', async (body) => {
    const paths = Array.isArray(body?.paths) ? body.paths : []
    if (paths.length === 0) return { ok: true, unstaged: [] }
    const r = await git(['reset', 'HEAD', '--', ...paths])
    if (r.code !== 0) {
      // 初始提交前没有 HEAD，用 rm --cached
      const r2 = await git(['rm', '--cached', '-r', '--', ...paths])
      if (r2.code !== 0) throw httpError(500, r2.err || 'git unstage 失败', 'GIT_FAIL')
    }
    return { ok: true, unstaged: paths }
  })

  method('git.commit', async (body) => {
    const message = typeof body?.message === 'string' ? body.message : ''
    if (message.trim() === '') throw httpError(400, '提交信息不能为空', 'EMPTY_MESSAGE')
    const r = await git(['commit', '-m', message])
    if (r.code !== 0) throw httpError(500, (r.err || r.out || 'git commit 失败').trim(), 'GIT_FAIL')
    return { ok: true, output: r.out.trim() }
  })

  method('git.commitFiles', async (body) => {
    const message = typeof body?.message === 'string' ? body.message : ''
    const paths = Array.isArray(body?.paths) ? body.paths : []
    if (message.trim() === '') throw httpError(400, '提交信息不能为空', 'EMPTY_MESSAGE')
    if (paths.length > 0) {
      const add = await git(['add', '--', ...paths])
      if (add.code !== 0) throw httpError(500, add.err || 'git add 失败', 'GIT_FAIL')
    }
    const r = await git(['commit', '-m', message, '--', ...paths])
    if (r.code !== 0) throw httpError(500, (r.err || r.out || 'git commit 失败').trim(), 'GIT_FAIL')
    return { ok: true, output: r.out.trim() }
  })

  method('git.discard', async (body) => {
    const paths = Array.isArray(body?.paths) ? body.paths : (typeof body?.path === 'string' ? [body.path] : [])
    if (paths.length === 0) return { ok: true }
    // 已跟踪的回退到 HEAD；未跟踪的直接删除
    const tracked = await git(['ls-files', '--', ...paths])
    const trackedSet = new Set(tracked.out.split('\n').map((s) => s.trim()).filter(Boolean))
    const tk = paths.filter((p) => trackedSet.has(p))
    const un = paths.filter((p) => !trackedSet.has(p))
    if (tk.length > 0) {
      const r = await git(['checkout', 'HEAD', '--', ...tk])
      if (r.code !== 0) throw httpError(500, r.err || 'git checkout 失败', 'GIT_FAIL')
    }
    for (const p of un) {
      try { await rm(resolve(root(), p), { recursive: true, force: true }) } catch { /* ignore */ }
    }
    return { ok: true }
  })

  method('git.discardAll', async () => {
    await git(['checkout', '--', '.'])
    const r = await git(['clean', '-fd'])
    if (r.code !== 0) throw httpError(500, r.err || 'git clean 失败', 'GIT_FAIL')
    return { ok: true }
  })

  method('git.branches', async () => {
    const r = await git(['branch', '--format=%(refname:short)%09%(HEAD)'])
    if (r.code !== 0) return { branches: [], current: null }
    const branches = r.out.split('\n').filter(Boolean).map((line) => {
      const [name, head] = line.split('\t')
      return { name, current: (head ?? '').trim() === '*' }
    })
    return { branches, current: branches.find((b) => b.current)?.name ?? null }
  })

  method('git.checkout', async (body) => {
    const name = typeof body?.branch === 'string' ? body.branch : ''
    if (name === '') throw httpError(400, '缺少 branch', 'BAD_INPUT')
    const r = await git(['checkout', name])
    if (r.code !== 0) throw httpError(500, (r.err || r.out).trim(), 'GIT_FAIL')
    return { ok: true }
  })

  method('git.createBranch', async (body) => {
    const name = typeof body?.name === 'string' ? body.name : ''
    if (name === '') throw httpError(400, '缺少 name', 'BAD_INPUT')
    const r = await git(['checkout', '-b', name])
    if (r.code !== 0) throw httpError(500, (r.err || r.out).trim(), 'GIT_FAIL')
    return { ok: true }
  })

  /** 显示某文件的某个版本内容。body: { path, ref? } */
  method('git.show', async (body) => {
    const p = typeof body?.path === 'string' ? body.path : ''
    const ref = typeof body?.ref === 'string' && body.ref !== '' ? body.ref : 'HEAD'
    if (p === '') throw httpError(400, '缺少 path', 'BAD_INPUT')
    const r = await git(['show', `${ref}:${p}`])
    if (r.code !== 0) throw httpError(404, (r.err || '取不到该版本').trim(), 'GIT_SHOW_FAIL')
    return { content: r.out }
  })

  /** 文件的历史版本列表。 */
  method('git.fileVersion', async (body) => {
    const p = typeof body?.path === 'string' ? body.path : ''
    if (p === '') throw httpError(400, '缺少 path', 'BAD_INPUT')
    const r = await git(['log', '--format=%H%x09%at%x09%s', '-n', '30', '--', p])
    if (r.code !== 0) return { versions: [] }
    const versions = r.out.split('\n').filter(Boolean).map((line) => {
      const [hash, at, subject] = line.split('\t')
      return { hash, time: Number(at) * 1000, message: subject ?? '' }
    })
    return { versions }
  })

  /** 提交图。body: { max? } */
  method('git.graph', async (body) => {
    const max = Number(body?.max ?? 100)
    const r = await git(['log', `-n${max}`, '--format=%H%x09%P%x09%an%x09%at%x09%s%x09%D'])
    if (r.code !== 0) return { commits: [] }
    const commits = r.out.split('\n').filter(Boolean).map((line) => {
      const [hash, parents, author, at, subject, refs] = line.split('\t')
      return {
        hash,
        parents: (parents ?? '').split(' ').filter(Boolean),
        author,
        time: Number(at) * 1000,
        message: subject ?? '',
        refs: (refs ?? '').split(',').map((s) => s.trim()).filter(Boolean),
      }
    })
    return { commits }
  })

  method('git.fetch', async () => {
    const r = await git(['fetch', '--all', '--prune'])
    if (r.code !== 0) throw httpError(500, (r.err || r.out).trim(), 'GIT_FAIL')
    return { ok: true, output: (r.out + r.err).trim() }
  })

  method('git.pull', async () => {
    const r = await git(['pull', '--ff-only'])
    if (r.code !== 0) throw httpError(500, (r.err || r.out).trim(), 'GIT_FAIL')
    return { ok: true, output: (r.out + r.err).trim() }
  })

  method('git.push', async () => {
    const r = await git(['push'])
    if (r.code !== 0) throw httpError(500, (r.err || r.out).trim(), 'GIT_FAIL')
    return { ok: true, output: (r.out + r.err).trim() }
  })

  method('git.undoLastCommit', async () => {
    const r = await git(['reset', '--soft', 'HEAD~1'])
    if (r.code !== 0) throw httpError(500, (r.err || r.out).trim(), 'GIT_FAIL')
    return { ok: true }
  })
}

/* ── terminal ──────────────────────────────────────────────────────────── */

export function registerTerminalRoutes({ method }, state) {
  const sessions = state.terminals // Map<string, {proc, root}>

  method('terminal.list', async () => ({
    terminals: [...sessions.entries()].map(([id, t]) => ({ id, root: t.root })),
  }))

  method('terminal.create', async (body) => {
    const base = typeof body?.root === 'string' ? resolve(body.root) : state.root
    const cols = Number(body?.cols ?? 80)
    const rows = Number(body?.rows ?? 24)
    const id = `t${Date.now()}${Math.floor(Math.random() * 1000)}`

    // Windows 下 PowerShell 默认按 GBK 输出，前端 xterm 按 UTF-8 解码会乱码。
    // 通过环境变量 + 启动参数把编码切成 UTF-8，同时保持真正的交互式 shell
    // （不用 Read-Host 包循环，否则会丢掉行编辑 / Tab 补全）。
    const isWin = process.platform === 'win32'
    // 设置里指定了 shell 就用它，否则用平台默认
    const customShell = state.settingsStore?.get?.('terminal')?.shell ?? ''
    const shell = typeof customShell === 'string' && customShell !== ''
      ? customShell
      : (isWin ? 'powershell.exe' : (process.env.SHELL || '/bin/bash'))
    const args = isWin
      ? ['-NoLogo', '-NoProfile', '-NoExit', '-Command',
         '$OutputEncoding=[Console]::OutputEncoding=[Text.Encoding]::UTF8; try { chcp 65001 | Out-Null } catch {}']
      : ['-i']

    const proc = spawn(shell, args, {
      cwd: existsSync(base) ? base : state.root,
      env: {
        ...process.env,
        TERM: 'xterm-256color',
        COLUMNS: String(cols),
        LINES: String(rows),
        // 让子进程输出走 UTF-8，避免中文乱码
        ...(process.platform === 'win32'
          ? { PYTHONIOENCODING: 'utf-8', POWERSHELL_TELEMETRY_OPTOUT: '1' }
          : {}),
      },
      windowsHide: true,
    })

    const term = { proc, root: base, buffer: '', id, subscribers: new Set() }
    sessions.set(id, term)

    // 输出进缓冲（供 since 补发），同时推给所有 SSE 订阅者
    const onData = (d) => {
      const chunk = d.toString('utf-8')
      term.buffer += chunk
      // 缓冲只保留最近 1MB，避免长会话吃内存
      if (term.buffer.length > 1024 * 1024) term.buffer = term.buffer.slice(-512 * 1024)
      for (const fn of term.subscribers) {
        try { fn(chunk) } catch { /* 单个订阅者出错不影响其它 */ }
      }
    }
    proc.stdout?.on('data', onData)
    proc.stderr?.on('data', onData)
    proc.on('close', () => {
      for (const fn of term.subscribers) {
        try { fn('\r\n[进程已退出]\r\n') } catch { /* ignore */ }
      }
      term.subscribers.clear()
      sessions.delete(id)
    })

    return { id }
  })

  method('terminal.input', async (body) => {
    const id = String(body?.id ?? '')
    const data = typeof body?.data === 'string' ? body.data : ''
    const t = sessions.get(id)
    if (t === undefined) throw httpError(404, '终端不存在', 'ENOENT')
    // SSH 会话：写进 ssh 通道
    if (t.ssh !== undefined && t.ssh !== null) {
      const ok = t.ssh.write(data)
      if (!ok) throw httpError(409, 'SSH 会话尚未就绪', 'SSH_NOT_READY')
      return { ok: true, kind: 'ssh' }
    }
    t.proc.stdin?.write(data)
    return { ok: true, kind: 'local' }
  })

  method('terminal.resize', async (body) => {
    const id = String(body?.id ?? '')
    const cols = Number(body?.cols)
    const rows = Number(body?.rows)
    const t = sessions.get(id)
    // SSH 会话支持真正的窗口大小同步
    if (t?.ssh !== undefined && t.ssh !== null) {
      if (Number.isFinite(cols) && Number.isFinite(rows)) t.ssh.resize(cols, rows)
      return { ok: true, kind: 'ssh' }
    }
    return { ok: true, kind: 'local' }
  })

  method('terminal.close', async (body) => {
    const id = String(body?.id ?? '')
    const t = sessions.get(id)
    if (t !== undefined) {
      if (t.ssh !== undefined && t.ssh !== null) {
        t.ssh.close()
        state.sshSessions.delete(id)
      } else {
        try { t.proc.kill() } catch { /* ignore */ }
      }
      sessions.delete(id)
    }
    return { ok: true }
  })

  /**
   * 读取终端输出（保留的轮询接口）。
   */
  method('terminal.probe', async (body) => {
    const id = String(body?.id ?? '')
    const cursor = Number(body?.cursor ?? 0)
    const t = sessions.get(id)
    if (t === undefined) return { data: '', cursor: 0, alive: false }
    const data = t.buffer.slice(cursor)
    return { data, cursor: t.buffer.length, alive: true }
  })

  /**
   * 前端真正的终端数据通道：先拿 ticket，再开
   *   GET /gufa-code/terminal-stream?ticket=..&root=..&id=..&since=..
   * 的 SSE 流。这里签发一个短期有效的 ticket（本地单用户，校验作用有限但保持协议一致）。
   */
  method('terminal.wsTicket', async (body) => {
    // 前端可能不带 id（先拿 ticket 再带 id 开流），此时只校验 ticket 存在性
    const id = String(body?.id ?? '')
    const ticket = `tk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
    state.tickets.set(ticket, { id, at: Date.now(), loose: id === '' })
    for (const [k, v] of state.tickets) {
      if (Date.now() - v.at > 60_000) state.tickets.delete(k)
    }
    return { ticket, supported: true }
  })
}

/* ── dev / float / misc ────────────────────────────────────────────────── */

export function registerMiscRoutes({ method }, state) {
  // 前端遥测：静默吞掉
  method('dev.log', async () => ({ ok: true }))
  method('dev.version', async () => ({ version: APP_VERSION, standalone: true }))

  // 摸鱼（整窗半透明悬浮层）：独立版不支持，明确返回不支持让前端隐藏入口
  const floatUnsupported = async () => { throw httpError(501, '独立版不支持摸鱼模式', 'UNSUPPORTED') }
  method('float.status', async () => ({ active: false, supported: false }))
  method('float.getPrefs', async () => ({ alpha: 1, supported: false }))
  method('float.setPrefs', async () => ({ ok: true, supported: false }))
  method('float.start', floatUnsupported)
  method('float.stop', async () => ({ ok: true }))
  method('float.windows', async () => ({ windows: [] }))
  method('float.diagnostics', async () => ({ ok: true }))
  method('float.openPrivacy', async () => ({ ok: true }))
  method('float.revealHelper', async () => ({ ok: true }))
  method('float.saveReport', async () => ({ ok: true }))
  method('float.saveExitState', async () => ({ ok: true }))
  method('float.consumeExitState', async () => ({ state: null }))

  // 工作区外的新窗口：独立版不支持（单窗口）
  method('app.newWindow', async () => { throw httpError(501, '独立版只支持单窗口', 'UNSUPPORTED') })

  // ── SSH：完全自带主机列表，不读系统 ~/.ssh/config ──

  /** 主机列表（来自软件内存储）。 */
  method('ssh.hosts', async () => {
    try {
      return { hosts: state.sshStore.list() }
    } catch (error) {
      throw httpError(500, '读取 SSH 主机失败：' + String(error?.message ?? error), 'SSH_STORE')
    }
  })

  /** 新增/更新主机。body: { alias, host, port, user, authType, password, remember, keyPath } */
  method('ssh.save', async (body) => {
    try {
      return state.sshStore.upsert(body ?? {})
    } catch (error) {
      throw httpError(400, String(error?.message ?? error), 'SSH_SAVE')
    }
  })

  method('ssh.remove', async (body) => {
    const alias = typeof body?.alias === 'string' ? body.alias : ''
    if (alias === '') throw httpError(400, '缺少 alias', 'BAD_INPUT')
    return state.sshStore.remove(alias)
  })

  /**
   * 建立内置 SSH 会话。
   * body: { alias? | host, port?, user?, password?, keyPath?, keyText?, cols, rows }
   * 返回 { id }：这个 id 就是一个终端，直接走 terminal-stream / input / resize。
   */
  method('ssh.connect', async (body) => {
    const alias = typeof body?.alias === 'string' ? body.alias : ''
    // 优先用软件内存储的凭据
    const saved = alias !== '' ? state.sshStore.credentials(alias) : null

    const host = saved?.host ?? (typeof body?.host === 'string' ? body.host : '')
    if (host === '') throw httpError(400, '缺少主机：请提供 alias 或 host', 'BAD_INPUT')

    const session = new SshSession({ alias: alias !== '' ? alias : host, host })
    state.sshSessions.set(session.id, session)
    state.terminals.set(session.id, session.term)

    try {
      await session.connect({
        host,
        port: Number(body?.port) || saved?.port || 22,
        username: typeof body?.user === 'string' && body.user !== ''
          ? body.user
          : (saved?.user ?? undefined),
        // 显式传入的密码优先，其次用存储里解出来的
        password: typeof body?.password === 'string' && body.password !== ''
          ? body.password
          : (saved?.password !== '' ? saved?.password : undefined),
        privateKeyPath: typeof body?.keyPath === 'string' && body.keyPath !== ''
          ? body.keyPath
          : (saved?.keyPath !== '' ? saved?.keyPath : undefined),
        // 也支持直接粘贴私钥内容
        privateKey: typeof body?.keyText === 'string' && body.keyText !== '' ? body.keyText : undefined,
        passphrase: typeof body?.passphrase === 'string' ? body.passphrase : undefined,
        cols: Number(body?.cols) || 80,
        rows: Number(body?.rows) || 24,
      })
    } catch (error) {
      state.sshSessions.delete(session.id)
      state.terminals.delete(session.id)
      throw httpError(502, `连接 ${host} 失败：${String(error?.message ?? error)}`, 'SSH_CONNECT')
    }

    return { id: session.id, host, alias: session.info.alias }
  })

  /** 列出当前 SSH 会话（调试用，前端暂不用）。 */
  method('ssh.sessions', async () => ({
    sessions: [...state.sshSessions.values()].map((s) => ({
      id: s.id,
      host: s.info.host,
      alias: s.info.alias,
      ready: s.ready,
    })),
  }))

  // 代码智能：独立版没有 LSP，返回空结果而不是报错
  method('lsp.warm', async () => ({ ok: true, supported: false }))
  method('lsp.definition', async () => ({ locations: [] }))
  method('code.definition', async () => ({ locations: [] }))
  method('code.tsDefinition', async () => ({ locations: [] }))
  method('code.readTsLib', async () => ({ content: '' }))
  method('code.resolvePath', async (body) => ({ path: typeof body?.path === 'string' ? body.path : '' }))
  method('lint.javascript', async () => ({ diagnostics: [] }))

  // @-引用文件匹配
  method('fs.matchFiles', async (body) => {
    const root = state.root
    const wanted = (Array.isArray(body?.files) ? body.files : []).map((f) => (typeof f === 'string' ? f : f?.path)).filter(Boolean)
    const matches = []
    for (const rel of wanted) {
      const abs = resolve(root, rel)
      try {
        const st = await stat(abs)
        matches.push({ path: rel, name: basename(rel), size: st.size, kind: st.isDirectory() ? 'dir' : 'file' })
      } catch { /* 不存在的直接跳过 */ }
    }
    return { matches }
  })

  /**
   * 拖放/粘贴上传：body: { root, dir, files: [{ name, data(base64) }] }
   * 返回 { written: [...] }
   */
  method('fs.upload', async (body) => {
    const root = state.root
    const dirRel = typeof body?.dir === 'string' ? body.dir : ''
    const files = Array.isArray(body?.files) ? body.files : []
    if (files.length === 0) return { written: [] }

    const dirAbs = resolve(root, dirRel)
    if (!existsSync(dirAbs)) await mkdir(dirAbs, { recursive: true })
    const written = []
    for (const f of files) {
      const name = typeof f?.name === 'string' && f.name !== '' ? f.name : `file-${Date.now()}`
      // 防目录穿越
      if (name.includes('/') || name.includes('\\') || name === '..') continue
      const b64 = typeof f?.data === 'string' ? f.data : ''
      const dst = join(dirAbs, name)
      await writeFile(dst, Buffer.from(b64, 'base64'))
      written.push(toPosix(relative(resolve(root), dst)))
    }
    return { written }
  })
}
