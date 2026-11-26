/**
 * 前端 RPC 路由实现（对齐 dsh-gufa-code client.js 的真实调用契约）。
 *
 * 前端用 `G.api(method, params)` 发 POST /api/<method>，响应 { ok, value }。
 * 方法名与参数结构必须严格匹配，否则前端直接报「方法不存在」。
 *
 * 已覆盖：
 *   project.*    open / create
 *   workspaces.* list / sessions（本地单工作区语义）
 *   fs.*         list / read / write / stat / create / delete / rename /
 *                copy / trash / untrash / reveal / mtimes / search / replace
 *   git.*        repos / status / diff / stage / unstage / commit / discard /
 *                discardAll / branches / checkout / createBranch / show /
 *                fileVersion / graph / fetch / pull / push / commitFiles / undoLastCommit
 *   terminal.*   create / close / list / input / resize / probe（PTY 走 child_process）
 *   chat.*       info / stream（转给 opencode）
 *   dev.*        log / version（前端遥测，静默丢弃）
 *   float.*      status/getPrefs/setPrefs 等（摸鱼模式，独立版统一返回不可用）
 */
import { readFile, writeFile, readdir, stat, mkdir, rm, rename, copyFile, cp } from 'node:fs/promises'
import { existsSync, statSync } from 'node:fs'
import { dirname, join, resolve, relative, sep, basename, extname, isAbsolute } from 'node:path'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'

/* ── 工具 ──────────────────────────────────────────────────────────────── */

/** 把 MSYS 风格路径 /d/x 转成 Windows 原生 D:\x（直接 resolve 会拼成 D:\d\x）。 */
export function toNativePath(p) {
  if (typeof p !== 'string') return p
  if (process.platform === 'win32') {
    const m = /^\/([a-zA-Z])(\/.*)?$/.exec(p)
    if (m !== null) {
      const rest = (m[2] ?? '').replace(/\//g, '\\')
      return `${m[1].toUpperCase()}:${rest === '' ? '\\' : rest}`
    }
  }
  return p
}

/** 工作区路径解析：拒绝越界访问。webview 传来的路径统一用 / 分隔。 */
function resolveInside(root, p) {
  const base = resolve(root)
  const raw = typeof p === 'string' ? p : ''
  const abs = resolve(base, raw)
  const rel = relative(base, abs)
  if (rel.startsWith('..') || rel.split(sep)[0] === '..') {
    throw httpError(400, '路径越界：' + raw, 'OUTSIDE_ROOT')
  }
  return abs
}

function httpError(status, message, code) {
  const e = new Error(message)
  e.status = status
  e.code = code ?? 'ERROR'
  return e
}

/** 转成前端使用的 posix 相对路径（前端一律用 / 分隔）。 */
function toRel(root, abs) {
  const rel = relative(resolve(root), abs)
  return rel.split(sep).join('/')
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

const BINARY_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.pdf', '.zip', '.gz', '.7z', '.rar',
  '.exe', '.dll', '.so', '.dylib', '.node', '.wasm', '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.mp3', '.mp4', '.avi', '.mov', '.mkv', '.wav', '.flac', '.class', '.jar', '.pyc',
])

const LANG_BY_EXT = {
  '.js': 'javascript', '.jsx': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
  '.ts': 'typescript', '.tsx': 'typescript', '.mts': 'typescript', '.cts': 'typescript',
  '.json': 'json', '.jsonc': 'json', '.html': 'html', '.htm': 'html', '.css': 'css',
  '.scss': 'scss', '.less': 'less', '.md': 'markdown', '.markdown': 'markdown',
  '.py': 'python', '.rb': 'ruby', '.go': 'go', '.rs': 'rust', '.java': 'java',
  '.c': 'c', '.h': 'c', '.cpp': 'cpp', '.cc': 'cpp', '.hpp': 'cpp', '.cs': 'csharp',
  '.sh': 'shell', '.bash': 'shell', '.zsh': 'shell', '.ps1': 'powershell',
  '.yml': 'yaml', '.yaml': 'yaml', '.toml': 'ini', '.ini': 'ini', '.xml': 'xml',
  '.sql': 'sql', '.php': 'php', '.swift': 'swift', '.kt': 'kotlin', '.lua': 'lua',
  '.vue': 'html', '.svelte': 'html', '.dockerfile': 'dockerfile',
}

function langOf(p) {
  const ext = extname(p).toLowerCase()
  return LANG_BY_EXT[ext] ?? 'plaintext'
}

/* ── fs 实现 ───────────────────────────────────────────────────────────── */

export function registerFsRoutes({ method }, state) {
  /** 列目录：返回 { entries: [{ name, path, kind }] }，前端按 kind==='dir' 判断。 */
  method('fs.list', async (body) => {
    const root = state.root
    const rel = typeof body?.path === 'string' ? body.path : ''
    const abs = resolveInside(root, rel)
    let items
    try {
      items = await readdir(abs, { withFileTypes: true })
    } catch (e) {
      throw httpError(404, '无法读取目录：' + rel + ' (' + e.code + ')', e.code ?? 'ENOENT')
    }
    const entries = items.map((e) => {
      const childRel = rel === '' ? e.name : `${rel}/${e.name}`
      return {
        name: e.name,
        path: childRel,
        kind: e.isDirectory() ? 'dir' : 'file',
      }
    })
    entries.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1))
    return { entries }
  })

  /** 读文件：返回 { path, content, language, revision }。二进制/超大文件给标记。 */
  method('fs.read', async (body) => {
    const root = state.root
    const rel = typeof body?.path === 'string' ? body.path : ''
    const abs = resolveInside(root, rel)
    let st
    try { st = await stat(abs) } catch { throw httpError(404, '文件不存在：' + rel, 'ENOENT') }
    if (st.isDirectory()) throw httpError(400, '这是一个目录：' + rel, 'EISDIR')

    const ext = extname(rel).toLowerCase()
    if (BINARY_EXT.has(ext)) {
      return { path: rel, content: '', language: 'plaintext', revision: String(st.mtimeMs), binary: true }
    }
    if (st.size > 8 * 1024 * 1024) {
      return { path: rel, content: '', language: 'plaintext', revision: String(st.mtimeMs), tooLarge: true }
    }
    const content = await readFile(abs, 'utf-8')
    return { path: rel, content, language: langOf(rel), revision: String(st.mtimeMs) }
  })

  /** 写文件：支持 expectedRevision 做乐观并发。返回 { revision }。 */
  method('fs.write', async (body) => {
    const root = state.root
    const rel = typeof body?.path === 'string' ? body.path : ''
    const content = typeof body?.content === 'string' ? body.content : ''
    const abs = resolveInside(root, rel)
    const expected = body?.expectedRevision
    if (expected !== undefined && expected !== null && expected !== '') {
      let cur = null
      try { cur = String((await stat(abs)).mtimeMs) } catch { cur = null }
      if (cur !== null && cur !== String(expected)) {
        // 前端按这个 code 显示「保存冲突」
        throw httpError(409, '文件已被外部修改，请重新加载后再保存', 'revision-conflict')
      }
    }
    await mkdir(dirname(abs), { recursive: true })
    await writeFile(abs, content, 'utf-8')
    const st = await stat(abs)
    return { path: rel, revision: String(st.mtimeMs), size: st.size, bytes: Buffer.byteLength(content) }
  })

  method('fs.stat', async (body) => {
    const rel = typeof body?.path === 'string' ? body.path : ''
    const abs = resolveInside(state.root, rel)
    try {
      const st = await stat(abs)
      return { exists: true, kind: st.isDirectory() ? 'dir' : 'file', size: st.size, mtime: st.mtimeMs }
    } catch {
      return { exists: false, kind: null, size: 0, mtime: 0 }
    }
  })

  method('fs.create', async (body) => {
    const rel = typeof body?.path === 'string' ? body.path : ''
    const kind = body?.kind === 'dir' ? 'dir' : 'file'
    const abs = resolveInside(state.root, rel)
    if (existsSync(abs)) throw httpError(409, '已存在：' + rel, 'EEXIST')
    if (kind === 'dir') await mkdir(abs, { recursive: true })
    else {
      await mkdir(dirname(abs), { recursive: true })
      await writeFile(abs, '', 'utf-8')
    }
    return { path: rel, kind }
  })

  method('fs.delete', async (body) => {
    const rel = typeof body?.path === 'string' ? body.path : ''
    const abs = resolveInside(state.root, rel)
    if (rel === '') throw httpError(400, '不能删除工作区根目录', 'EROOT')
    if (!existsSync(abs)) throw httpError(404, '不存在：' + rel, 'ENOENT')
    await rm(abs, { recursive: true, force: true })
    return { path: rel, deleted: true }
  })

  method('fs.rename', async (body) => {
    const rel = typeof body?.path === 'string' ? body.path : ''
    const nextRel = typeof body?.nextPath === 'string' ? body.nextPath : ''
    const abs = resolveInside(state.root, rel)
    const nextAbs = resolveInside(state.root, nextRel)
    if (!existsSync(abs)) throw httpError(404, '不存在：' + rel, 'ENOENT')
    if (existsSync(nextAbs)) throw httpError(409, '目标已存在：' + nextRel, 'EEXIST')
    await mkdir(dirname(nextAbs), { recursive: true })
    await rename(abs, nextAbs)
    return { path: rel, nextPath: nextRel }
  })

  method('fs.copy', async (body) => {
    const root = state.root
    const from = Array.isArray(body?.from) ? body.from : []
    const to = typeof body?.to === 'string' ? body.to : ''
    const copied = []
    for (const src of from) {
      const srcAbs = resolveInside(root, src)
      if (!existsSync(srcAbs)) continue
      const dstRel = to === '' ? basename(src) : `${to}/${basename(src)}`
      let dstAbs = resolveInside(root, dstRel)
      if (existsSync(dstAbs)) {
        // 同名自动加后缀，避免覆盖
        const ext = extname(src)
        const stem = basename(src, ext)
        let n = 1
        while (existsSync(dstAbs)) {
          const cand = to === '' ? `${stem} copy${n === 1 ? '' : ' ' + n}${ext}` : `${to}/${stem} copy${n === 1 ? '' : ' ' + n}${ext}`
          dstAbs = resolveInside(root, cand)
          n += 1
        }
      }
      await mkdir(dirname(dstAbs), { recursive: true })
      await cp(srcAbs, dstAbs, { recursive: true })
      copied.push(toRel(root, dstAbs))
    }
    return { copied }
  })

  method('fs.pasteClipboard', async () => {
    // 无法可靠读系统剪贴板里的文件列表 → 前端会回退提示
    const e = httpError(400, '系统剪贴板里没有可粘贴的文件', 'clipboard-empty')
    e.code = 'clipboard-empty'
    throw e
  })

  method('fs.trash', async (body) => {
    // 独立版没有系统回收站集成：移到工作区内的 .gufa-trash 目录，可 undo
    const root = state.root
    const rel = typeof body?.path === 'string' ? body.path : ''
    const abs = resolveInside(root, rel)
    if (!existsSync(abs)) throw httpError(404, '不存在：' + rel, 'ENOENT')
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const trashDir = join(root, '.gufa-trash')
    await mkdir(trashDir, { recursive: true })
    const dst = join(trashDir, id)
    await rename(abs, dst)
    state.trash.set(id, { from: abs, at: Date.now() })
    return { id, path: rel }
  })

  method('fs.untrash', async (body) => {
    const root = state.root
    const id = typeof body?.id === 'string' ? body.id : ''
    const rel = typeof body?.path === 'string' ? body.path : ''
    const src = join(root, '.gufa-trash', id)
    if (!existsSync(src)) throw httpError(404, '回收站里没有这一项', 'ENOENT')
    const dst = resolveInside(root, rel)
    await mkdir(dirname(dst), { recursive: true })
    await rename(src, dst)
    state.trash.delete(id)
    return { id, path: rel }
  })

  method('fs.reveal', async (body) => {
    // 打开系统文件管理器并选中
    const rel = typeof body?.path === 'string' ? body.path : ''
    const abs = resolveInside(state.root, rel)
    if (!existsSync(abs)) throw httpError(404, '不存在：' + rel, 'ENOENT')
    const st = statSync(abs)
    if (process.platform === 'win32') {
      if (st.isDirectory()) await runCmd('explorer.exe', [abs], state.root)
      else await runCmd('explorer.exe', ['/select,', abs], state.root)
    } else if (process.platform === 'darwin') {
      await runCmd('open', ['-R', abs], state.root)
    } else {
      await runCmd('xdg-open', [st.isDirectory() ? abs : dirname(abs)], state.root)
    }
    return { ok: true }
  })

  method('fs.mtimes', async (body) => {
    const root = state.root
    const paths = Array.isArray(body?.paths) ? body.paths : []
    const files = {}
    for (const p of paths) {
      try {
        const st = await stat(resolveInside(root, p))
        files[p] = { mtime: st.mtimeMs, size: st.size }
      } catch {
        files[p] = { mtime: 0, size: 0, missing: true }
      }
    }
    return { files }
  })

  /** 全局搜索：返回 { results: [{ path, matches: [{ line, text }] }] }。 */
  method('fs.search', async (body) => {
    const root = state.root
    const query = typeof body?.query === 'string' ? body.query : ''
    if (query === '') return { results: [], truncated: false, total: 0 }
    return searchFiles(root, query, body?.options ?? {})
  })

  /** 全局替换。body: { root, query, replacement, options, files? } */
  method('fs.replace', async (body) => {
    const root = state.root
    const query = String(body?.query ?? '')
    const replacement = String(body?.replacement ?? '')
    const opts = body?.options ?? {}
    const useRegex = opts.regex === true
    const caseSensitive = opts.caseSensitive === true
    if (query === '') throw httpError(400, '缺少 query', 'BAD_INPUT')

    let re
    try {
      re = useRegex
        ? new RegExp(query, 'g' + (caseSensitive ? '' : 'i'))
        : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g' + (caseSensitive ? '' : 'i'))
    } catch { throw httpError(400, '正则表达式无效', 'BAD_REGEX') }

    // 只替换指定文件（前端会把搜索结果里的文件列表传进来）
    const only = Array.isArray(body?.files)
      ? new Set(body.files.map((f) => (typeof f === 'string' ? f : f?.path)))
      : null

    let targetFiles
    if (only !== null) {
      targetFiles = [...only].filter(Boolean)
    } else {
      // 没指定文件 → 先按 query 搜一遍，再对命中的文件替换
      const found = await searchFiles(root, query, opts)
      targetFiles = found.results.map((r) => r.path)
    }

    const replacedFiles = []
    for (const rel of targetFiles) {
      const abs = resolveInside(root, rel)
      let text
      try { text = await readFile(abs, 'utf-8') } catch { continue }
      re.lastIndex = 0
      if (!re.test(text)) continue
      re.lastIndex = 0
      const next = text.replace(re, replacement)
      await writeFile(abs, next, 'utf-8')
      replacedFiles.push(rel)
    }
    return { replacedFiles }
  })
}

/** 递归搜索工作区文本文件。fs.search 与 fs.replace 共用。 */
async function searchFiles(root, query, opts = {}) {
  const maxFiles = Number(opts.maxFiles ?? 200)
  const maxMatches = Number(opts.maxMatches ?? 500)
  const caseSensitive = opts.caseSensitive === true
  const useRegex = opts.regex === true

  let test
  try {
    test = useRegex
      ? new RegExp(query, caseSensitive ? '' : 'i')
      : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? '' : 'i')
  } catch {
    throw httpError(400, '正则表达式无效', 'BAD_REGEX')
  }

  const include = String(opts.include ?? '').trim()
  const exclude = String(opts.exclude ?? '').trim()
  const results = []
  let total = 0
  let truncated = false

  const walk = async (dirRel, depth) => {
    if (truncated || depth > 12 || results.length >= maxFiles) return
    let items
    try { items = await readdir(resolveInside(root, dirRel), { withFileTypes: true }) } catch { return }
    for (const it of items) {
      if (truncated) return
      const name = it.name
      if (name === 'node_modules' || name === '.git' || name === '.gufa-trash' || name === '.codebuddy-home') continue
      const childRel = dirRel === '' ? name : `${dirRel}/${name}`
      if (exclude !== '' && new RegExp(globToRegex(exclude)).test(childRel)) continue
      if (it.isDirectory()) { await walk(childRel, depth + 1); continue }
      if (BINARY_EXT.has(extname(name).toLowerCase())) continue
      if (include !== '' && !new RegExp(globToRegex(include)).test(childRel)) continue
      if (results.length >= maxFiles) { truncated = true; return }
      let text
      try {
        const abs = resolveInside(root, childRel)
        const st = await stat(abs)
        if (st.size > 1024 * 1024) continue
        text = await readFile(abs, 'utf-8')
      } catch { continue }
      const lines = text.split(/\r?\n/)
      const matches = []
      for (let i = 0; i < lines.length; i += 1) {
        if (!test.test(lines[i])) continue
        matches.push({ line: i + 1, text: lines[i].slice(0, 400) })
        total += 1
        if (total >= maxMatches) { truncated = true; break }
      }
      if (matches.length > 0) results.push({ path: childRel, matches })
      if (truncated) return
    }
  }
  await walk('', 0)
  return { results, truncated, total }
}

/** 简易 glob → 正则（支持 * ** ? ）。 */
function globToRegex(glob) {
  let out = ''
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i]
    if (c === '*') {
      if (glob[i + 1] === '*') { out += '.*'; i += 1 } else out += '[^/]*'
    } else if (c === '?') out += '[^/]'
    else if ('\\^$.|+()[]{}'.includes(c)) out += '\\' + c
    else out += c
  }
  return out
}

export function createFsState() {
  return { trash: new Map() }
}
