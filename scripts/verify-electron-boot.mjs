/**
 * 验证 Electron 主进程的 boot 逻辑（不依赖真实窗口）：
 * 用相同方式组装 server，确认 Electron 要加载的 URL 能正常提供 IDE。
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import * as bridge from '../src/opencode-bridge.js'
import {
  createApp, registerCoreRoutes, registerGitRoutes,
  registerOpencodeRoutes, startServer,
} from '../src/server.js'

const here = dirname(fileURLToPath(import.meta.url))
const webDir = join(here, '..', 'web')

const { api, state } = createApp({ root: process.cwd() })
registerCoreRoutes(api, state)
registerGitRoutes(api, state)
registerOpencodeRoutes(api, state, bridge)

const { server, port } = await startServer({
  state, routes: api.routes, streams: api.streams, staticDir: webDir, port: 0,
})

const base = `http://127.0.0.1:${port}`
const checks = []
async function check(name, cond, detail) {
  checks.push({ name, ok: Boolean(cond), detail })
}

const idx = await fetch(base + '/')
const idxText = await idx.text()
check('首页可访问', idx.status === 200 && idxText.includes('古法编程'), `HTTP ${idx.status}`)
check('含 ModuleLoader 定义', idxText.includes('__ModuleLoader__'))
check('引用 client.js', idxText.includes('./client.js'))
check('引用 react-bundle', idxText.includes('react-bundle.js'))

const client = await fetch(base + '/client.js')
check('client.js 可访问', client.status === 200)
const react = await fetch(base + '/vendor/react-bundle.js')
check('React bundle 可访问', react.status === 200)

const info = await fetch(base + '/api/opencode.info', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
}).then((r) => r.json())
check('opencode.info 可用', info.ok === true && info.value.ready === true, JSON.stringify(info))

const dir = await fetch(base + '/api/fs.readdir', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: '.' }),
}).then((r) => r.json())
check('fs.readdir 可用', dir.ok === true && Array.isArray(dir.value), JSON.stringify(dir).slice(0, 80))

server.close()

let passed = 0
for (const c of checks) {
  console.log(`  ${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.detail ? ' — ' + c.detail : ''}`)
  if (c.ok) passed++
}
console.log(`\n${passed}/${checks.length} passed`)
process.exit(passed === checks.length ? 0 : 1)
