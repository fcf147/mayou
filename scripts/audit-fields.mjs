/**
 * 字段级接口核对：验证前端传入的参数键，后端实现里真的用到了；
 * 以及后端返回的字段，前端真的读了。
 *
 * 用法: node scripts/audit-fields.mjs
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const clientSrc = readFileSync(join(root, 'web', 'client.js'), 'utf-8')

/* 收集后端每个方法的源码块（用于检查 body.xxx 用法） */
function backendBlocks() {
  const blocks = new Map()
  for (const file of readdirSync(join(root, 'src'))) {
    if (!file.endsWith('.js')) continue
    const src = readFileSync(join(root, 'src', file), 'utf-8')
    const re = /\b(method|stream)\s*\(\s*['"]([A-Za-z][\w.]*)['"]\s*,\s*async\s*\(?\s*([\w{}\s,]*)\)?\s*=>/g
    let m
    while ((m = re.exec(src)) !== null) {
      // 取到下一个同级注册为止
      const rest = src.slice(m.index, m.index + 6000)
      const nextIdx = rest.slice(10).search(/\n\s*(?:method|stream)\s*\(\s*['"]/)
      const body = nextIdx > 0 ? rest.slice(0, nextIdx + 10) : rest
      blocks.set(m[2], { file, kind: m[1], body })
    }
  }
  return blocks
}

/* 前端每个方法调用的参数键 + 读取的返回字段 */
function frontendUsage() {
  const usage = new Map()
  const re = /(?:G\.api|G\.stream)\s*\(\s*['"]([A-Za-z][\w.]*)['"]\s*,?\s*(\{[^}]*\})?/g
  let m
  while ((m = re.exec(clientSrc)) !== null) {
    const name = m[1]
    const argText = m[2] ?? ''
    if (!usage.has(name)) usage.set(name, { keys: new Set(), sites: 0 })
    const entry = usage.get(name)
    entry.sites += 1
    for (const km of argText.matchAll(/([A-Za-z_$][\w$]*)\s*:/g)) entry.keys.add(km[1])
  }
  return usage
}

const backend = backendBlocks()
const frontend = frontendUsage()

const problems = []

console.log('=== 参数键核对（前端传了，但后端没读过）===\n')
for (const [name, info] of [...frontend.entries()].sort()) {
  const be = backend.get(name)
  if (be === undefined) continue
  const body = be.body
  const unusedKeys = []
  for (const key of info.keys) {
    // 后端可能用 body?.key / body.key / body?.key ===  / 解构 { key }
    const patterns = [
      new RegExp(`body\\??\\.${key}\\b`),
      new RegExp(`\\b${key}\\b\\s*[,}]`),          // 解构
      new RegExp(`\\b${key}\\b\\s*=`),             // 重命名解构
      new RegExp(`'${key}'`),
      new RegExp(`"${key}"`),
    ]
    const used = patterns.some((p) => p.test(body))
    if (!used) unusedKeys.push(key)
  }
  if (unusedKeys.length > 0) {
    console.log(`  ${name}  (${be.file})`)
    console.log(`    前端传了但后端未读: ${unusedKeys.join(', ')}`)
    problems.push({ name, kind: 'param', keys: unusedKeys })
  }
}
if (problems.length === 0) console.log('  （无问题）')
console.log('')

/* 返回字段核对：后端 return 的对象键 vs 前端读取的 .xxx */
console.log('=== 返回字段核对（后端返回但前端未读 / 前端读但后端没返回）===\n')
const fieldProblems = []

for (const [name, be] of [...backend.entries()].sort()) {
  // 找出 return { ... } 的顶层键（只取最后一次 return）
  const returns = [...be.body.matchAll(/return\s*\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g)]
  if (returns.length === 0) continue
  const last = returns[returns.length - 1][1]
  const returnedKeys = new Set()
  for (const km of last.matchAll(/(?:^|,)\s*([A-Za-z_$][\w$]*)\s*:/g)) returnedKeys.add(km[1])
  for (const km of last.matchAll(/\.\.\.\s*([A-Za-z_$][\w$]*)/g)) returnedKeys.add(`...${km[1]}`)

  if (returnedKeys.size === 0) continue

  // 前端是否读了这个方法返回值上的字段：value.xxx / result.xxx / doc.xxx
  // 粗略：在整个 client.js 里找 "await G.api('name'...)" 之后 500 字符内的 .key
  const callSites = [...clientSrc.matchAll(new RegExp(`(?:G\\.api|G\\.stream)\\s*\\(\\s*['"]${name.replace(/\./g, '\\.')}['"]`, 'g'))]
  const readKeys = new Set()
  for (const cs of callSites) {
    const after = clientSrc.slice(cs.index, cs.index + 900)
    for (const km of after.matchAll(/\.([A-Za-z_$][\w$]*)/g)) readKeys.add(km[1])
  }

  const notRead = [...returnedKeys].filter((k) => !k.startsWith('...') && !readKeys.has(k))
  if (notRead.length > 0 && notRead.length < returnedKeys.size) {
    fieldProblems.push({ name, file: be.file, notRead })
  }
}

for (const p of fieldProblems) {
  console.log(`  ${p.name}  (${p.file})`)
  console.log(`    后端返回但前端未读: ${p.notRead.join(', ')}`)
}
if (fieldProblems.length === 0) console.log('  （无问题）')
console.log('')

console.log(`小结：参数问题 ${problems.length} 项，返回字段待确认 ${fieldProblems.length} 项`)
