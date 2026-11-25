/**
 * 独立宿主的可行性验证：client.js 能否在没有 DSH 的环境里挂载并渲染。
 *
 * 用真实 React 19 + 一个最小的 Cordis ctx（只实现 client.js 实际用到的服务）。
 * 目标不是完整功能，而是确认「插件能在裸宿主里跑起来」。
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const clientCode = readFileSync(join(root, 'web', 'client.js'), 'utf8')

let passed = 0
let failed = 0
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ok   ${name}`) }
  else { failed++; console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`) }
}

/* ── 真实 React 19 ── */
const React = (await import('react')).default

/* ── 最小 DOM 桩（够 client.js 顶层代码执行即可） ── */
const noop = () => {}
function makeEl(tag) {
  return {
    tag, dataset: {}, style: {}, children: [], textContent: '',
    setAttribute: noop, getAttribute: () => null, removeAttribute: noop,
    appendChild: noop, append: noop, remove: noop, removeChild: noop,
    addEventListener: noop, removeEventListener: noop,
    closest: () => null, querySelector: () => null, querySelectorAll: () => [],
    getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }),
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    insertBefore: noop, replaceChild: noop, cloneNode() { return makeEl(tag) },
  }
}
const documentStub = {
  createElement: makeEl,
  createTextNode: (t) => ({ ...makeEl('#text'), textContent: t }),
  documentElement: makeEl('html'),
  head: makeEl('head'), body: makeEl('body'),
  querySelector: () => null, querySelectorAll: () => [],
  addEventListener: noop, removeEventListener: noop,
  getElementById: () => null,
}
const windowStub = {
  __ModuleLoader__: { load(def) { windowStub.__definition = def } },
  setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (id) => clearTimeout(id),
  setInterval: () => 0, clearInterval: noop,
  addEventListener: noop, removeEventListener: noop,
  matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
  location: { protocol: 'file:', host: 'localhost', href: 'file:///x' },
  monaco: undefined, require: undefined,
}
const localStorageStub = {
  store: new Map(),
  getItem(k) { return this.store.has(k) ? this.store.get(k) : null },
  setItem(k, v) { this.store.set(k, String(v)) },
  removeItem(k) { this.store.delete(k) },
}

/* ── 执行 client.js ── */
new Function(
  'window', 'document', 'localStorage', 'location', 'fetch',
  'TextDecoder', 'AbortController', 'MutationObserver', 'console',
  clientCode,
)(
  windowStub, documentStub, localStorageStub, windowStub.location,
  async () => ({ ok: true, status: 200, json: async () => ({ ok: true, value: null }) }),
  TextDecoder, AbortController,
  class { observe() {} disconnect() {} },
  console,
)

const def = windowStub.__definition
check('client.js 注册模块', def !== undefined && def.id === 'dsh-gufa-code', def?.id)
check('factory 是函数', typeof def?.factory === 'function')

/* ── 最小 Cordis ctx ── */
const registered = []
const slotsApi = {
  inject(o, cb) { const e = cb(); return typeof e === 'function' ? e : noop },
  register(options, component) { registered.push({ options, component }); return noop },
}
const localeApi = {
  register() { return noop }, bind: () => (k) => k, subscribe: () => noop,
}
const ctx = {
  get(name) {
    if (name === 'locale') return localeApi
    if (name === 'slots') return slotsApi
    if (name === 'layout') return { selectPanel: noop }
    if (name === 'uiWorkspace') return { pickDirectory: async () => null }
    return undefined
  },
  effect(fn) { const d = fn(); return typeof d === 'function' ? d : noop },
  inject(names, cb) { cb({ slots: slotsApi, get: ctx.get, effect: ctx.effect }); return noop },
}

let plugin
try {
  plugin = def.factory((name) => {
    if (name === 'react') return React
    throw new Error('未知依赖: ' + name)
  })
  check('factory 可调用（仅依赖 react）', typeof plugin?.apply === 'function')
} catch (e) {
  check('factory 可调用（仅依赖 react）', false, e.message)
  process.exit(1)
}

try { plugin.apply(ctx); check('apply 无异常', true) }
catch (e) { check('apply 无异常', false, e.message) }

/* ── 槽位与 G ── */
const names = registered.map((r) => r.options.name)
check('注册了 main 槽', names.includes('main'), names.join(','))
check('注册了 shell.overlay', names.includes('shell.overlay'))

const G = windowStub.__GUFA_CODE__?.G
check('暴露 G', G !== undefined)
// EditorPane 被包成 React.memo(...)，typeof 是 object 而非 function
const isComponent = (v) => typeof v === 'function' || (typeof v === 'object' && v !== null && v.$$typeof !== undefined)
check('G 有编辑器组件（React.memo 包装）', isComponent(G?.EditorPane), typeof G?.EditorPane)
check('G 有文件树', typeof G?.Explorer === 'function')
check('G 有 Git 面板', typeof G?.GitPanel === 'function')
check('G 有终端', typeof G?.TerminalPane === 'function')
check('G 有后端切换', typeof G?.getBackend === 'function' && typeof G?.setBackend === 'function')
check('G 有状态机', typeof G?.chatTransition === 'function')

/* ── 渲染 main 组件（用真实 React 的 renderToString 需要 react-dom/server） ── */
const main = registered.find((r) => r.options.name === 'main')
check('main 组件是函数', typeof main?.component === 'function')

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
