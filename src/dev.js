/**
 * 无窗口启动（调试用）：只起 HTTP 服务，用浏览器访问。
 * 方便在 Electron 之前验证前端与 API 是否正常。
 *
 * 用法：node src/dev.js [--port 8123] [--root <dir>]
 */
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import * as bridge from './opencode-bridge.js'
import {
  createApp, registerCoreRoutes, registerGitRoutes,
  registerOpencodeRoutes, startServer,
} from './server.js'

const here = dirname(fileURLToPath(import.meta.url))

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name)
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback
}

const port = Number(arg('port', '8123'))
// MSYS 风格 /d/x 直接 resolve 会变成 D:\d\x，必须先转原生路径
const rawRoot = arg('root', process.cwd())
const root = resolve(/^\/[a-zA-Z](\/|$)/.test(rawRoot)
  ? rawRoot.replace(/^\/([a-zA-Z])(\/.*)?$/, (_, d, rest) => `${d.toUpperCase()}:${rest ?? '\\'}`)
  : rawRoot)

// 独立版自带 SSH 主机存储（开发时放项目内的 .codebuddy-home）
const { SshStore } = await import('./ssh-store.js')
const sshStore = new SshStore(resolve(root, '.codebuddy-home'))
const providerStore = new ProviderStore(resolve(root, '.codebuddy-home'))
const settingsStore = new SettingsStore(resolve(root, '.codebuddy-home'))

const { api, state } = createApp({ root, sshStore, providerStore, settingsStore })
registerCoreRoutes(api, state)
registerGitRoutes(api, state)
registerOpencodeRoutes(api, state, bridge)

const { port: actual } = await startServer({
  state,
  routes: api.routes,
  streams: api.streams,
  staticDir: join(here, '..', 'web'),
  port,
})

console.log(`古法编程 · opencode`)
console.log(`  工作区: ${state.root}`)
console.log(`  地址:   http://127.0.0.1:${actual}/`)
const found = bridge.findOpencodeBin()
console.log(`  opencode: ${found === null ? '未找到（IDE 其它功能不受影响）' : found.bin}`)
