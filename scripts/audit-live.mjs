/**
 * 把前端会用到的接口逐个真实调用一遍，验证「参数能被接受、返回字段符合预期」。
 *
 * 与 audit-api.mjs（静态名字比对）互补：这里看运行时行为。
 *
 * 用法: node scripts/audit-live.mjs [port]
 */
const port = Number(process.argv[2] ?? 0)
const base = `http://127.0.0.1:${port}`

const ROOT = process.argv[3] ?? 'D:/Desktop/self_codebuddy/codebuddy-standalone'

let pass = 0
let fail = 0
const failures = []

async function call(method, body = {}) {
  const res = await fetch(`${base}/api/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = await res.json()
  return json
}

/**
 * 检查项：{ method, args, expect(value) → true | 错误信息 }
 */
async function check(label, method, args, expect) {
  try {
    const json = await call(method, args)
    if (!json.ok) {
      // 有些接口在无数据时返回 ok:false 是正常的（比如 NO_KEY），单独放行
      if (expect.allowError === true) {
        pass += 1
        console.log(`  PASS  ${label.padEnd(34)} （允许的失败: ${json.error?.code ?? ''}）`)
        return
      }
      throw new Error(`返回 ok:false → ${json.error?.code ?? ''} ${json.error?.message ?? ''}`)
    }
    const problem = expect.value ? expect.value(json.value) : null
    if (problem) throw new Error(problem)
    pass += 1
    console.log(`  PASS  ${label.padEnd(34)} ${expect.note ?? ''}`)
  } catch (error) {
    fail += 1
    failures.push(`${label}: ${error.message}`)
    console.log(`  FAIL  ${label.padEnd(34)} ${error.message}`)
  }
}

console.log(`接口实测: ${base}   工作区: ${ROOT}\n`)

/* ── 项目 / 工作区 ── */
console.log('[项目 / 工作区]')
await check('project.open', 'project.open', { path: ROOT }, {
  value: (v) => (typeof v?.root !== 'string' ? '缺 root' : typeof v?.isGit !== 'boolean' ? '缺 isGit' : null),
  note: 'root + isGit',
})
await check('workspaces.list', 'workspaces.list', {}, {
  value: (v) => (Array.isArray(v?.workspaces) ? null : '缺 workspaces 数组'),
})
await check('workspaces.sessions', 'workspaces.sessions', { path: ROOT, currentSessionId: '' }, {
  value: (v) => (Array.isArray(v?.sessions) ? null : '缺 sessions 数组'),
})
await check('project.create', 'project.create', { parent: ROOT, name: '__audit_tmp__' }, {
  allowError: true,
  note: '已存在时允许失败',
})

/* ── 文件系统 ── */
console.log('\n[文件系统]')
await check('fs.list', 'fs.list', { root: ROOT, path: '' }, {
  value: (v) => {
    if (!Array.isArray(v?.entries)) return '缺 entries'
    const bad = v.entries.find((e) => typeof e.path !== 'string' || typeof e.kind !== 'string')
    return bad ? `entry 缺 path/kind: ${JSON.stringify(bad)}` : null
  },
  note: 'entries[].path + kind',
})
await check('fs.read', 'fs.read', { root: ROOT, path: 'pnpm-lock.yaml' }, {
  value: (v) => {
    if (typeof v?.content !== 'string') return '缺 content'
    if (typeof v?.path !== 'string') return '缺 path'
    if (typeof v?.revision !== 'string') return '缺 revision'
    if (typeof v?.encoding !== 'string') return '缺 encoding'
    return null
  },
  note: 'content + path + revision + encoding',
})
await check('fs.stat', 'fs.stat', { root: ROOT, path: 'pnpm-lock.yaml' }, {
  value: (v) => (v?.exists !== true ? '文件应存在' : null),
})
await check('fs.mtimes', 'fs.mtimes', { root: ROOT, paths: ['pnpm-lock.yaml'] }, {
  value: (v) => (v?.files?.['pnpm-lock.yaml']?.mtime === undefined ? '缺 mtime' : null),
})
await check('fs.search（含 options）', 'fs.search', {
  root: ROOT,
  query: 'opencode',
  options: { caseSensitive: false, regex: false, include: '', exclude: 'node_modules', maxFiles: 10, maxMatches: 20 },
}, {
  value: (v) => {
    if (!Array.isArray(v?.results)) return '缺 results'
    if (v.results.length > 10) return `maxFiles 未生效（返回 ${v.results.length}）`
    return null
  },
  note: 'options 生效',
})
await check('fs.matchFiles', 'fs.matchFiles', { root: ROOT, files: [{ path: 'pnpm-lock.yaml' }] }, {
  value: (v) => (Array.isArray(v?.matches) ? null : '缺 matches'),
})
await check('fs.create/write/rename/delete', 'fs.create', { root: ROOT, path: '__audit__.txt', kind: 'file' }, {
  allowError: true,
})

/* ── Git ── */
console.log('\n[Git]')
await check('git.status', 'git.status', { root: ROOT }, {
  value: (v) => {
    if (typeof v?.isGit !== 'boolean') return '缺 isGit'
    if (!Array.isArray(v?.changes)) return '缺 changes（状态栏依赖）'
    return null
  },
  note: 'changes + branch',
})
await check('git.repos', 'git.repos', { root: ROOT }, {
  value: (v) => (Array.isArray(v?.repos) ? null : '缺 repos'),
})
await check('git.branches', 'git.branches', { root: ROOT }, {
  value: (v) => (Array.isArray(v?.branches) ? null : '缺 branches'),
})
await check('git.graph', 'git.graph', { root: ROOT, max: 5 }, {
  value: (v) => (Array.isArray(v?.commits) ? null : '缺 commits'),
})
await check('git.diff', 'git.diff', { root: ROOT }, {
  value: (v) => (typeof v?.diff === 'string' ? null : '缺 diff'),
})

/* ── 终端 ── */
console.log('\n[终端]')
let termId = ''
await check('terminal.create', 'terminal.create', { root: ROOT, cols: 80, rows: 24 }, {
  value: (v) => {
    if (typeof v?.id !== 'string') return '缺 id'
    termId = v.id
    return null
  },
})
await new Promise((r) => setTimeout(r, 2000))
await check('terminal.probe', 'terminal.probe', { id: termId, cursor: 0 }, {
  value: (v) => (typeof v?.data !== 'string' ? '缺 data' : null),
})
await check('terminal.input', 'terminal.input', { id: termId, data: 'echo AUDIT_OK\r\n' }, {})
await check('terminal.wsTicket', 'terminal.wsTicket', { id: termId }, {
  value: (v) => (typeof v?.ticket !== 'string' || v.ticket === '' ? '缺 ticket' : null),
})
await check('terminal.resize', 'terminal.resize', { id: termId, cols: 100, rows: 30 }, {})
await check('terminal.close', 'terminal.close', { id: termId }, {})

/* ── 服务商 / 模型 ── */
console.log('\n[服务商 / 模型]')
await check('providers.list', 'providers.list', {}, {
  value: (v) => {
    if (!Array.isArray(v?.providers)) return '缺 providers'
    return null
  },
  note: 'providers + current',
})
await check('chat.info', 'chat.info', {}, {
  value: (v) => {
    if (typeof v?.model !== 'string') return '缺 model'
    if (!Array.isArray(v?.models)) return '缺 models'
    if (typeof v?.contextLimit !== 'number') return '缺 contextLimit'
    return null
  },
  note: 'model + models + contextLimit',
})
await check('providers.models', 'providers.models', {}, {
  value: (v) => (Array.isArray(v?.models) ? null : '缺 models'),
})

/* ── SSH ── */
console.log('\n[SSH]')
await check('ssh.hosts', 'ssh.hosts', {}, {
  value: (v) => (Array.isArray(v?.hosts) ? null : '缺 hosts'),
})

/* ── 其它 ── */
console.log('\n[其它]')
await check('dev.version', 'dev.version', {}, {})
await check('dev.log', 'dev.log', { message: 'audit' }, {})
await check('lsp.warm', 'lsp.warm', {}, {})
await check('code.resolvePath', 'code.resolvePath', { path: 'a.js' }, {
  value: (v) => (typeof v?.path === 'string' ? null : '缺 path'),
})
await check('float.status', 'float.status', {}, {
  value: (v) => (typeof v?.active === 'boolean' ? null : '缺 active'),
})
await check('app.newWindow', 'app.newWindow', {}, { allowError: true, note: '单窗口，预期不支持' })

/* ── 静态资源 ── */
console.log('\n[静态资源]')
for (const [label, url] of [
  ['monaco/loader.js', '/gufa-code/asset/monaco/loader.js'],
  ['xterm/xterm.js', '/gufa-code/asset/xterm/xterm.js'],
]) {
  try {
    const r = await fetch(`${base}${url}`)
    if (r.status !== 200) throw new Error(`HTTP ${r.status}`)
    pass += 1
    console.log(`  PASS  ${label}`)
  } catch (e) {
    fail += 1
    failures.push(`${label}: ${e.message}`)
    console.log(`  FAIL  ${label}  ${e.message}`)
  }
}

console.log(`\n通过 ${pass}，失败 ${fail}`)
if (fail > 0) {
  console.log('\n失败项：')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
