/**
 * 端到端回归：在真实运行中的实例上，把前端会用到的 API 全部打一遍。
 *
 * 用法：node scripts/regress-api.mjs <port>
 * 逐项输出 PASS/FAIL，最后给出汇总；任何一项失败都以非零码退出。
 */
const port = Number(process.argv[2] ?? 8123)
const base = `http://127.0.0.1:${port}`
const ROOT = process.argv[3] ?? 'D:/Desktop/self_codebuddy/dsh-gufa-code'

let pass = 0
let fail = 0
const failures = []

async function call(method, body = {}, { stream = false } = {}) {
  const res = await fetch(`${base}/api/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (stream) return res
  const json = await res.json()
  if (!json.ok) {
    const err = new Error(json.error?.message ?? 'failed')
    err.code = json.error?.code
    throw err
  }
  return json.value
}

async function check(name, fn) {
  try {
    const detail = await fn()
    pass += 1
    console.log(`  PASS  ${name}${detail === undefined ? '' : '  ' + detail}`)
  } catch (error) {
    fail += 1
    failures.push(`${name}: ${error.message}`)
    console.log(`  FAIL  ${name}  ${error.message}`)
  }
}

console.log(`回归目标: ${base}\n`)

// ── project / workspaces ──
let root = ROOT
await check('project.open', async () => {
  const v = await call('project.open', { path: ROOT })
  root = v.root
  if (typeof v.root !== 'string') throw new Error('缺 root')
  if (typeof v.isGit !== 'boolean') throw new Error('缺 isGit（状态栏会显示非 Git 仓库）')
  return `root=${v.root} isGit=${v.isGit}`
})

await check('workspaces.list', async () => {
  const v = await call('workspaces.list', {})
  if (!Array.isArray(v.workspaces)) throw new Error('缺 workspaces 数组')
  return `count=${v.workspaces.length}`
})

await check('workspaces.sessions', async () => {
  const v = await call('workspaces.sessions', { path: root, currentSessionId: '' })
  if (!Array.isArray(v.sessions)) throw new Error('缺 sessions 数组')
  return `count=${v.sessions.length}`
})

// ── fs ──
await check('fs.list(根)', async () => {
  const v = await call('fs.list', { root, path: '' })
  if (!Array.isArray(v.entries)) throw new Error('缺 entries')
  const bad = v.entries.find((e) => typeof e.path !== 'string' || typeof e.kind !== 'string')
  if (bad) throw new Error('entry 缺 path/kind: ' + JSON.stringify(bad))
  return `entries=${v.entries.length}`
})

await check('fs.read', async () => {
  const v = await call('fs.read', { root, path: 'package.json' })
  if (typeof v.content !== 'string') throw new Error('缺 content')
  if (typeof v.path !== 'string') throw new Error('缺 path（tab 名字会空）')
  if (typeof v.revision !== 'string') throw new Error('缺 revision')
  return `len=${v.content.length} lang=${v.language}`
})

await check('fs.stat', async () => {
  const v = await call('fs.stat', { root, path: 'package.json' })
  if (v.exists !== true) throw new Error('文件应存在')
  return `kind=${v.kind} size=${v.size}`
})

await check('fs.search', async () => {
  const v = await call('fs.search', { root, query: 'opencode', options: { maxFiles: 10, maxMatches: 20 } })
  if (!Array.isArray(v.results)) throw new Error('缺 results')
  return `files=${v.results.length} total=${v.total}`
})

await check('fs.create/write/read/rename/delete 闭环', async () => {
  const a = `.__regress_${Date.now()}.txt`
  const b = a.replace('.txt', '_r.txt')
  await call('fs.create', { root, path: a, kind: 'file' })
  await call('fs.write', { root, path: a, content: 'regress' })
  const r = await call('fs.read', { root, path: a })
  if (r.content !== 'regress') throw new Error('写后读不一致')
  await call('fs.rename', { root, path: a, nextPath: b })
  await call('fs.delete', { root, path: b })
  return 'ok'
})

await check('fs.mtimes', async () => {
  const v = await call('fs.mtimes', { root, paths: ['package.json'] })
  if (v.files === undefined) throw new Error('缺 files')
  if (v.files['package.json']?.mtime === undefined) throw new Error('缺 mtime')
  return 'ok'
})

// ── git ──
await check('git.status', async () => {
  const v = await call('git.status', { root })
  if (typeof v.isGit !== 'boolean') throw new Error('缺 isGit')
  if (!Array.isArray(v.changes)) throw new Error('缺 changes（状态栏读这个字段）')
  if (v.isGit && typeof v.branch !== 'string') throw new Error('缺 branch')
  return `isGit=${v.isGit} branch=${v.branch} changes=${v.changes.length}`
})

await check('git.repos', async () => {
  const v = await call('git.repos', { root })
  if (!Array.isArray(v.repos)) throw new Error('缺 repos')
  return `count=${v.repos.length}`
})

await check('git.branches', async () => {
  const v = await call('git.branches', { root })
  if (!Array.isArray(v.branches)) throw new Error('缺 branches')
  return `count=${v.branches.length} current=${v.current}`
})

await check('git.graph', async () => {
  const v = await call('git.graph', { root, max: 5 })
  if (!Array.isArray(v.commits)) throw new Error('缺 commits')
  return `commits=${v.commits.length}`
})

await check('git.diff', async () => {
  const v = await call('git.diff', { root })
  if (typeof v.diff !== 'string') throw new Error('缺 diff')
  return `len=${v.diff.length}`
})

// ── terminal ──
await check('terminal 创建/输入/读取/关闭', async () => {
  const t = await call('terminal.create', { root, cols: 80, rows: 24 })
  if (typeof t.id !== 'string') throw new Error('缺 id')
  await new Promise((r) => setTimeout(r, 2000))
  const p1 = await call('terminal.probe', { id: t.id, cursor: 0 })
  if (typeof p1.data !== 'string') throw new Error('缺 data')
  await call('terminal.input', { id: t.id, data: 'echo REGRESS_OK\r\n' })
  await new Promise((r) => setTimeout(r, 2500))
  const p2 = await call('terminal.probe', { id: t.id, cursor: p1.cursor })
  if (!p2.data.includes('REGRESS_OK')) throw new Error('命令输出未回显')
  await call('terminal.close', { id: t.id })
  return 'ok'
})

// ── chat（SSE）──
await check('chat.info', async () => {
  const v = await call('chat.info', {})
  if (v.ready !== true) throw new Error('opencode 未就绪')
  return `provider=${v.provider} ready=${v.ready}`
})

await check('chat.stream', async () => {
  const res = await call('chat.stream', {
    messages: [{ role: 'user', content: '只回答两个字：正常' }],
    context: {},
  }, { stream: true })
  const text = await res.text()
  if (!text.includes('"delta"') && !text.includes('"error"')) throw new Error('没有 delta 或 error 帧: ' + text.slice(0, 120))
  if (text.includes('"error"')) throw new Error('返回错误帧: ' + text.slice(0, 200))
  return `frames=${text.split('\n\n').filter(Boolean).length}`
})

// ── 静态资产 ──
await check('Monaco 资产', async () => {
  const r = await fetch(`${base}/gufa-code/asset/monaco/loader.js`)
  if (r.status !== 200) throw new Error(`loader.js 返回 ${r.status}`)
  return 'loader.js 200'
})

await check('xterm 资产', async () => {
  const r = await fetch(`${base}/gufa-code/asset/xterm/xterm.js`)
  if (r.status !== 200) throw new Error(`xterm.js 返回 ${r.status}`)
  return 'xterm.js 200'
})

// ── 汇总 ──
console.log(`\n通过 ${pass}，失败 ${fail}`)
if (fail > 0) {
  console.log('\n失败项：')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
console.log('全部通过 ✓')

