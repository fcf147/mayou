/**
 * 前后端接口一致性核对。
 *
 * 做三件事：
 *   1. 从 web/client.js 提取前端实际调用的 G.api / G.stream 方法名
 *   2. 从 src/*.js 提取后端注册的 method / stream 名
 *   3. 双向比对，列出「前端调用但后端缺失」和「后端注册但前端未用」
 *
 * 用法: node scripts/audit-api.mjs
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/* ── 1. 前端调用 ───────────────────────────────────────────────────────── */

const clientSrc = readFileSync(join(root, 'web', 'client.js'), 'utf-8')

/** 收集前端 G.api / G.stream 调用，并尽量抓出参数键名。 */
function collectFrontend(src) {
  const calls = new Map()

  // G.api('name', { a, b })  /  G.api("name")  /  api('name', {...})
  const direct = /(?:G\.api|G\.stream|\bapi|\bstream)\s*\(\s*['"]([A-Za-z][\w.]*)['"]/g
  let m
  while ((m = direct.exec(src)) !== null) {
    const name = m[1]
    if (!calls.has(name)) calls.set(name, { name, kind: m[0].includes('stream') ? 'stream' : 'api', params: new Set() })
    // 抓同一调用里紧跟的对象字面量的顶层键
    const after = src.slice(m.index + m[0].length, m.index + m[0].length + 600)
    const objStart = after.indexOf('{')
    if (objStart >= 0 && objStart < 30) {
      const params = extractTopLevelKeys(after.slice(objStart))
      for (const k of params) calls.get(name).params.add(k)
    }
  }

  // 间接：方法名来自常量（如 G.infoMethod()），单独记录
  return calls
}

/** 从 `{ a: 1, b: {c:2} }` 里取顶层键。 */
function extractTopLevelKeys(text) {
  const keys = []
  let depth = 0
  let i = 0
  let expectingKey = false
  let buf = ''
  while (i < text.length) {
    const ch = text[i]
    if (ch === '{' || ch === '[' || ch === '(') {
      depth += 1
      if (depth === 1) { expectingKey = true; i += 1; continue }
    } else if (ch === '}' || ch === ']' || ch === ')') {
      depth -= 1
      if (depth === 0) break
    } else if (depth === 1 && ch === ',') {
      expectingKey = true
      i += 1
      continue
    } else if (depth === 1 && expectingKey && /[\w$]/.test(ch)) {
      // 读一个键
      let j = i
      let key = ''
      while (j < text.length && /[\w$]/.test(text[j])) { key += text[j]; j += 1 }
      // 后面必须是冒号（排除对象简写里的函数体）
      let k = j
      while (k < text.length && /\s/.test(text[k])) k += 1
      if (text[k] === ':') keys.push(key)
      expectingKey = false
      i = j
      continue
    }
    i += 1
  }
  return keys
}

/* ── 2. 后端注册 ───────────────────────────────────────────────────────── */

function collectBackend() {
  const registrations = new Map()
  const srcDir = join(root, 'src')
  for (const file of readdirSync(srcDir)) {
    if (!file.endsWith('.js')) continue
    const src = readFileSync(join(srcDir, file), 'utf-8')
    const re = /\b(method|stream)\s*\(\s*['"]([A-Za-z][\w.]*)['"]/g
    let m
    while ((m = re.exec(src)) !== null) {
      registrations.set(m[2], { name: m[2], kind: m[1], file })
    }
  }
  return registrations
}

/* ── 3. 非 /api 路由 ───────────────────────────────────────────────────── */

function collectSpecialRoutes() {
  const server = readFileSync(join(root, 'src', 'server.js'), 'utf-8')
  const routes = []
  // if (path === '/xxx')
  for (const m of server.matchAll(/path\s*===\s*['"]([^'"]+)['"]/g)) routes.push(m[1])
  // path.startsWith('/xxx/')
  for (const m of server.matchAll(/path\.startsWith\(\s*['"]([^'"]+)['"]/g)) routes.push(`${m[1]}*`)
  return routes
}

/* ── 执行 ─────────────────────────────────────────────────────────────── */

const frontend = collectFrontend(clientSrc)
const backend = collectBackend()
const special = collectSpecialRoutes()

const missing = [...frontend.keys()].filter((k) => !backend.has(k)).sort()
const unusedRaw = [...backend.keys()].filter((k) => !frontend.has(k)).sort()

/**
 * 前端「间接调用」的白名单：这些方法名出现在前端代码里，
 * 只是通过变量/常量返回（如 G.infoMethod() 返回 'opencode.info'），
 * 静态正则抓不到，需要手工确认。
 */
const INDIRECT = new Map([
  ['opencode.info', 'G.infoMethod() 返回值（当前独立版固定走这个）'],
  ['opencode.stream', 'G.chatMethod() 返回值（当前独立版固定走这个）'],
  ['chat.info', 'G.infoMethod() 返回值，后端切到 dsh 时用'],
  ['chat.stream', 'G.chatMethod() 返回值，后端切到 dsh 时用'],
])

/** 保留但不给前端用的接口（调试 / 兼容 / 未来功能），不算问题。 */
const KEPT_ON_PURPOSE = new Map([
  ['project.info', '兼容旧调用与排障'],
  ['project.setRoot', '兼容旧调用与排障'],
  ['git.diff', 'Git 面板未直接调用，但排障时有用；保留'],
  ['providers.models', '给外部脚本/未来界面用'],
  ['ssh.sessions', 'SSH 会话排障'],
  ['settings.export', '设置导出/迁移，暂无界面入口'],
  ['settings.import', '设置导入/迁移，暂无界面入口'],
  ['settings.get', '前端用 settings.all，单组读取留给外部'],
])

const unused = unusedRaw.filter((k) => !KEPT_ON_PURPOSE.has(k) && !INDIRECT.has(k))
const indirect = [...INDIRECT.keys()].filter((k) => backend.has(k)).sort()
// 前端自己的间接调用（在 INDIRECT 里且前端也有）
const indirectFrontend = [...frontend.keys()].filter((k) => INDIRECT.has(k) && backend.has(k)).sort()
const matched = [...frontend.keys()].filter((k) => backend.has(k)).sort()

console.log('=== 概览 ===')
console.log(`前端调用 : ${frontend.size}`)
console.log(`后端注册 : ${backend.size}`)
console.log(`已匹配   : ${matched.length}`)
console.log(`前端缺后端: ${missing.length}`)
console.log(`后端未使用: ${unused.length}`)
console.log('')

if (missing.length > 0) {
  console.log('❌ 前端调用但后端没有实现：')
  for (const k of missing) {
    const info = frontend.get(k)
    console.log(`  ${k}  [${info.kind}]  参数: ${[...info.params].join(', ') || '(无)'}`)
  }
  console.log('')
}

if (unused.length > 0) {
  console.log('⚠️  后端注册但前端未调用（且不在保留清单里）：')
  for (const k of unused) {
    const info = backend.get(k)
    console.log(`  ${k}  [${info.kind}]  (${info.file})`)
  }
  console.log('')
}

if (indirect.length > 0) {
  console.log('ℹ️  间接调用（静态扫描抓不到，实际会用）：')
  for (const k of indirect) console.log(`  ${k}  —— ${INDIRECT.get(k)}`)
  console.log('')
}

if (KEPT_ON_PURPOSE.size > 0) {
  console.log('ℹ️  有意保留的后端接口（前端暂不调用）：')
  for (const [k, why] of KEPT_ON_PURPOSE) {
    console.log(`  ${k}  —— ${why}`)
  }
  console.log('')
}

console.log('=== 已匹配接口及前端传入的参数 ===')
for (const k of matched) {
  const info = frontend.get(k)
  const be = backend.get(k)
  console.log(`  ${k}  [${be.kind}]  ${[...info.params].join(', ') || '(无参数)'}`)
}
console.log('')

console.log('=== 非 /api 特殊路由 ===')
for (const r of special) console.log(`  ${r}`)
console.log('')

// 前端引用的地址片段
const literalUrls = [...clientSrc.matchAll(/['"](gufa-code\/[a-z-]+|\/gufa-code\/[a-z/-]+)['"]/g)].map((m) => m[1])
if (literalUrls.length > 0) {
  console.log('=== 前端硬编码的地址 ===')
  for (const u of new Set(literalUrls)) console.log(`  ${u}`)
}

if (missing.length > 0) process.exit(1)
