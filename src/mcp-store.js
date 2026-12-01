/**
 * MCP（Model Context Protocol）服务器管理。
 *
 * 设计依据 opencode 原生的 mcp 配置机制（实测 opencode mcp add 生成的格式）：
 *   "mcp": { "servers": {
 *       "名字": { "type": "local",  "command": ["npx", "-y", "xxx"], "env": {...} },
 *       "名字": { "type": "remote", "url": "https://...", "headers": {...} }
 *   } }
 *
 * 用户配置存放在 <dataDir>/mcp.json。
 * 每次 chat.stream 时由 buildConfigFromProvider 注入到 opencode 配置里，
 * 并同时通过 ACP session/new 的 mcpServers 参数传给 opencode。
 *
 * 注意：MCP 服务器命令由用户自己添加，与本机安装的 node/npx 有关；
 * 本机没装对应运行时导致的启动失败会由 opencode 侧报错，我们不隐藏它。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export class MCPStore {
  constructor(dataDir) {
    this.file = join(dataDir, 'mcp.json')
    this.servers = []
    this.load()
  }

  load() {
    try {
      if (!existsSync(this.file)) return
      const parsed = JSON.parse(readFileSync(this.file, 'utf-8'))
      const servers = Array.isArray(parsed?.servers) ? parsed.servers : []
      this.servers = servers.filter((s) => s !== null && typeof s === 'object' && typeof s.id === 'string' && s.id !== '')
    } catch {
      // 配置损坏时不覆盖，等下次保存再写回（避免吞掉用户的配置）
    }
  }

  save() {
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSync(this.file, JSON.stringify({ servers: this.servers }, null, 2), 'utf-8')
      return true
    } catch {
      return false
    }
  }

  list() {
    return this.servers.map((s) => ({
      id: s.id,
      name: typeof s.name === 'string' ? s.name : s.id,
      type: s.type === 'remote' ? 'remote' : 'local',
      command: Array.isArray(s.command) ? s.command : [],
      url: typeof s.url === 'string' ? s.url : '',
      headers: s.headers !== null && typeof s.headers === 'object' ? s.headers : {},
      env: s.env !== null && typeof s.env === 'object' ? s.env : {},
      enabled: s.enabled !== false,
    }))
  }

  /** 新增或更新。id 必填；type=local 需要 command，type=remote 需要 url。 */
  upsert(input) {
    const id = String(input?.id ?? '').trim()
    if (id === '') throw Object.assign(new Error('缺少服务器名称'), { code: 'EINVAL' })
    const type = input?.type === 'remote' ? 'remote' : 'local'

    let command = []
    if (type === 'local') {
      command = Array.isArray(input?.command)
        ? input.command.map((c) => String(c)).filter((c) => c !== '')
        : String(input?.command ?? '').trim().split(/\s+/).filter((c) => c !== '')
      if (command.length === 0) throw Object.assign(new Error('本地服务器需要填写启动命令'), { code: 'EINVAL' })
    }

    const headers = {}
    if (input?.headers !== null && typeof input?.headers === 'object') {
      for (const [k, v] of Object.entries(input.headers)) {
        if (String(k).trim() !== '') headers[String(k).trim()] = String(v ?? '')
      }
    }
    const env = {}
    if (input?.env !== null && typeof input?.env === 'object') {
      for (const [k, v] of Object.entries(input.env)) {
        if (String(k).trim() !== '') env[String(k).trim()] = String(v ?? '')
      }
    }

    const entry = {
      id,
      name: typeof input?.name === 'string' && input.name.trim() !== '' ? input.name.trim() : id,
      type,
      enabled: input?.enabled !== false,
      ...(type === 'local' ? { command } : { url: String(input?.url ?? '').trim() }),
    }
    if (type === 'remote' && Object.keys(headers).length > 0) entry.headers = headers
    if (type === 'local' && Object.keys(env).length > 0) entry.env = env

    const idx = this.servers.findIndex((s) => s.id === id)
    if (idx >= 0) this.servers[idx] = entry
    else this.servers.push(entry)

    this.save()
    return this.list().find((s) => s.id === id)
  }

  remove(id) {
    this.servers = this.servers.filter((s) => s.id !== id)
    this.save()
    return { ok: true }
  }

  /** 生成 opencode.json 里的 mcp 段（只含启用的项）。 */
  toOpenCodeConfig() {
    const servers = {}
    for (const s of this.servers) {
      if (s.enabled === false) continue
      if (s.type === 'remote') {
        if (typeof s.url !== 'string' || s.url === '') continue
        servers[s.id] = {
          type: 'remote',
          url: s.url,
          ...(Object.keys(s.headers ?? {}).length > 0 ? { headers: s.headers } : {}),
        }
      } else {
        const command = Array.isArray(s.command) ? s.command : []
        if (command.length === 0) continue
        servers[s.id] = {
          type: 'local',
          command,
          ...(Object.keys(s.env ?? {}).length > 0 ? { env: s.env } : {}),
        }
      }
    }
    return Object.keys(servers).length > 0 ? { servers } : null
  }

  /** 生成 ACP session/new 的 mcpServers 参数（数组形式）。 */
  toACPServers() {
    return this.servers
      .filter((s) => s.enabled !== false)
      .map((s) => s.type === 'remote'
        ? { name: s.id, type: 'remote', url: s.url, headers: s.headers ?? {} }
        : { name: s.id, type: 'local', command: s.command ?? [] })
  }
}
