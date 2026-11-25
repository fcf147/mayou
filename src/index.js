/**
 * 独立版入口：单一可执行程序。
 *
 * 用 bun --compile 打成单个 exe。启动后：
 *   1. 起本地 HTTP 服务（含 API + 静态前端）
 *   2. 用系统默认浏览器打开（无 Electron 依赖，体积小）
 *
 * 也支持 --headless 只起服务不开浏览器。
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'

import * as bridge from './opencode-bridge.js'
import { ASSETS, EMBEDDED_OPENCODE_CONFIG } from './assets.js'
import {
  createApp, registerCoreRoutes, registerGitRoutes,
  registerOpencodeRoutes, startServer,
} from './server.js'

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name)
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback
}
const hasFlag = (name) => process.argv.includes('--' + name)

const here = dirname(fileURLToPath(import.meta.url))

/** 静态资源位置：编译后从可执行文件旁边找 web/，源码运行则用 ../web。 */
function findWebDir() {
  const candidates = [
    join(here, 'web'),
    join(here, '..', 'web'),
    join(dirname(process.execPath), 'web'),
  ]
  for (const c of candidates) if (existsSync(join(c, 'index.html'))) return c
  return join(here, '..', 'web')
}

const root = resolve(arg('root', process.cwd()))
const port = Number(arg('port', '8123'))
const webDir = findWebDir()

const { api, state } = createApp({ root, embeddedConfig: EMBEDDED_OPENCODE_CONFIG })
registerCoreRoutes(api, state)
registerGitRoutes(api, state)
registerOpencodeRoutes(api, state, bridge)

const { port: actual } = await startServer({
  state,
  routes: api.routes,
  streams: api.streams,
  assets: new Map(Object.entries(ASSETS)),
  port,
})

const url = `http://127.0.0.1:${actual}/`
const found = bridge.findOpencodeBin()

console.log('')
console.log('  古法编程 · opencode')
console.log('  ─────────────────────────────────')
console.log(`  工作区    ${state.root}`)
console.log(`  地址      ${url}`)
console.log(`  opencode  ${found === null ? '未找到（可在 IDE 内继续使用其它功能）' : found.bin}`)
console.log('  ─────────────────────────────────')
console.log('  按 Ctrl+C 退出')
console.log('')

if (!hasFlag('headless')) {
  const opener = process.platform === 'win32' ? 'cmd'
    : process.platform === 'darwin' ? 'open' : 'xdg-open'
  const openerArgs = process.platform === 'win32' ? ['/c', 'start', '', url] : [url]
  try {
    spawn(opener, openerArgs, { detached: true, stdio: 'ignore', windowsHide: true }).unref()
  } catch {
    console.log('  无法自动打开浏览器，请手动访问上面的地址')
  }
}
