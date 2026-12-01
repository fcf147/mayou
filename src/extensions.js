/**
 * 扩展（插件）系统。
 *
 * 设计目标：
 *   - 插件是一个本地文件夹：plugin.json（清单）+ main.js（入口）
 *   - 在 Node VM 沙箱中执行，只能调用我们显式暴露的 API
 *   - 提供 commands（注册命令）、themes（注册主题）、panels（注册侧边栏入口）
 *   - 插件元数据与启用状态持久化在 <userData>/extensions.json
 *
 * 安全边界（重要）：
 *   - 不给插件 require / process / fs 直接访问
 *   - 只允许 pluginApi 里显式列出的方法
 *   - 插件来源由用户自己添加（本地目录 / 在线安装到固定目录），我们不自动执行
 *     未知来源代码。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, cpSync, rmSync } from 'node:fs'
import { dirname, join, basename, resolve } from 'node:path'
import vm from 'node:vm'

const MAX_PLUGIN_JS = 2 * 1024 * 1024 // 单插件 main.js 最大 2MB

export class ExtensionStore {
  constructor(dataDir) {
    this.file = join(dataDir, 'extensions.json')
    this.dir = join(dataDir, 'extensions')
    this.entries = []
    this.load()
  }

  load() {
    try {
      mkdirSync(this.dir, { recursive: true })
    } catch { /* ignore */ }
    try {
      if (!existsSync(this.file)) return
      const parsed = JSON.parse(readFileSync(this.file, 'utf-8'))
      const list = Array.isArray(parsed?.entries) ? parsed.entries : []
      this.entries = list.filter((e) => e && typeof e.id === 'string' && e.id !== '')
    } catch { /* 保留原文件，不覆盖 */ }
  }

  save() {
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSync(this.file, JSON.stringify({ entries: this.entries }, null, 2), 'utf-8')
      return true
    } catch { return false }
  }

  list() {
    return this.entries.map((e) => ({
      id: e.id,
      name: e.name ?? e.id,
      version: e.version ?? '0.0.0',
      description: e.description ?? '',
      enabled: e.enabled !== false,
      source: e.source ?? 'local',
      path: e.path ?? '',
      installedAt: e.installedAt ?? 0,
    }))
  }

  get(id) {
    return this.entries.find((e) => e.id === id) ?? null
  }

  /**
   * 从本地目录安装插件。
   * 校验 plugin.json 必填字段：id / name / version / main。
   */
  installFromDir(srcDir) {
    const dir = resolve(String(srcDir ?? ''))
    if (!existsSync(dir)) throw Object.assign(new Error('目录不存在'), { code: 'ENOENT' })
    const manifestPath = join(dir, 'plugin.json')
    if (!existsSync(manifestPath)) throw Object.assign(new Error('缺少 plugin.json'), { code: 'NO_MANIFEST' })

    let manifest
    try { manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) }
    catch { throw Object.assign(new Error('plugin.json 不是合法 JSON'), { code: 'BAD_MANIFEST' }) }

    const id = String(manifest.id ?? '').trim()
    if (id === '' || !/^[A-Za-z0-9._-]+$/.test(id)) {
      throw Object.assign(new Error('插件 id 只能是字母数字与 . _ -'), { code: 'BAD_ID' })
    }
    const main = String(manifest.main ?? 'main.js').trim()
    if (!existsSync(join(dir, main))) throw Object.assign(new Error('缺少入口文件 ' + main), { code: 'NO_MAIN' })

    const target = join(this.dir, id)
    try {
      rmSync(target, { recursive: true, force: true })
      cpSync(dir, target, { recursive: true })
    } catch (e) {
      throw Object.assign(new Error('复制插件失败：' + e.message), { code: 'COPY_FAIL' })
    }

    const entry = {
      id,
      name: String(manifest.name ?? id),
      version: String(manifest.version ?? '0.0.0'),
      description: String(manifest.description ?? ''),
      main,
      enabled: true,
      source: 'local',
      path: target,
      installedAt: Date.now(),
      manifest,
    }
    const idx = this.entries.findIndex((e) => e.id === id)
    if (idx >= 0) this.entries[idx] = entry
    else this.entries.push(entry)
    this.save()
    return this.list().find((e) => e.id === id)
  }

  /** 从 URL 下载安装（仅支持 http/https，落到固定目录后按本地安装处理）。 */
  async installFromUrl(url) {
    const u = new URL(String(url ?? ''))
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      throw Object.assign(new Error('只支持 http/https 地址'), { code: 'BAD_URL' })
    }
    const tmp = join(this.dir, '__download__' + Date.now())
    mkdirSync(tmp, { recursive: true })
    try {
      // 市场插件约定为 zip，但当前没有解压库；先支持直链到单文件插件目录的
      // plugin.json + main.js 两个 URL（形如 <url>/plugin.json）。
      const manifestUrl = u.href.endsWith('/') ? u.href + 'plugin.json' : u.href + '/plugin.json'
      const res = await fetch(manifestUrl)
      if (!res.ok) throw Object.assign(new Error('下载 plugin.json 失败：HTTP ' + res.status), { code: 'DOWNLOAD_FAIL' })
      const manifest = await res.json()
      const main = String(manifest.main ?? 'main.js')
      const mainUrl = u.href.endsWith('/') ? u.href + main : u.href + '/' + main
      const res2 = await fetch(mainUrl)
      if (!res2.ok) throw Object.assign(new Error('下载入口文件失败：HTTP ' + res2.status), { code: 'DOWNLOAD_FAIL' })
      writeFileSync(join(tmp, 'plugin.json'), JSON.stringify(manifest, null, 2))
      writeFileSync(join(tmp, main), await res2.text())
      // 标记为 remote 来源再走统一的校验安装
      const result = this.installFromDir(tmp)
      result.source = 'remote'
      const entry = this.get(result.id)
      if (entry !== null) { entry.source = 'remote'; entry.url = u.href; this.save() }
      return result
    } finally {
      try { rmSync(tmp, { recursive: true, force: true }) } catch { /* ignore */ }
    }
  }

  enable(id, enabled) {
    const e = this.get(id)
    if (e === null) throw Object.assign(new Error('插件不存在'), { code: 'NOT_FOUND' })
    e.enabled = enabled === true
    this.save()
    return this.list().find((x) => x.id === id)
  }

  remove(id) {
    const e = this.get(id)
    if (e !== null && typeof e.path === 'string') {
      try { rmSync(e.path, { recursive: true, force: true }) } catch { /* ignore */ }
    }
    this.entries = this.entries.filter((x) => x.id !== id)
    this.save()
    return { ok: true }
  }

  /**
   * 在沙箱里激活一个插件，返回它注册的能力。
   * pluginApi 由调用方传入（commands/themes/panels 的注册函数）。
   */
  activate(id, pluginApi = {}) {
    const e = this.get(id)
    if (e === null || e.enabled === false) return { ok: false, reason: 'disabled' }
    const mainPath = join(e.path, e.main ?? 'main.js')
    if (!existsSync(mainPath)) return { ok: false, reason: 'no-main' }

    let code = ''
    try {
      code = readFileSync(mainPath, 'utf-8')
    } catch (err) {
      return { ok: false, reason: 'read-failed', message: String(err?.message ?? err) }
    }
    if (code.length > MAX_PLUGIN_JS) return { ok: false, reason: 'too-large' }

    const registered = { commands: [], themes: [], panels: [], contributions: [] }
    const api = {
      registerCommand(name, handler) {
        if (typeof name !== 'string' || name === '' || typeof handler !== 'function') return
        registered.commands.push({ name, handler })
      },
      registerTheme(theme) {
        if (theme !== null && typeof theme === 'object') registered.themes.push(theme)
      },
      registerPanel(panel) {
        if (panel !== null && typeof panel === 'object') registered.panels.push(panel)
      },
      contribute(kind, value) {
        if (typeof kind === 'string') registered.contributions.push({ kind, value })
      },
      log() {
        /* 插件日志静默丢弃，避免污染程序输出 */
      },
      ...pluginApi,
    }

    const sandbox = Object.create(null)
    sandbox.module = { exports: {} }
    sandbox.exports = sandbox.module.exports
    sandbox.pluginApi = api
    sandbox.console = { log: () => {}, warn: () => {}, error: () => {} }
    sandbox.setTimeout = () => 0
    sandbox.clearTimeout = () => {}
    sandbox.setInterval = () => 0
    sandbox.clearInterval = () => {}

    try {
      const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } })
      const script = new vm.Script(code, { filename: basename(mainPath), timeout: 5000 })
      script.runInContext(context, { timeout: 5000 })
      return { ok: true, registered }
    } catch (err) {
      return { ok: false, reason: 'activate-failed', message: String(err?.message ?? err) }
    }
  }

  /** 激活全部启用的插件，汇总贡献。 */
  activateAll(pluginApi = {}) {
    const results = []
    for (const e of this.entries) {
      if (e.enabled === false) continue
      results.push({ id: e.id, ...this.activate(e.id, pluginApi) })
    }
    return results
  }
}
