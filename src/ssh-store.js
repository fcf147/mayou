/**
 * 独立 SSH 主机存储：完全自带，不读系统的 ~/.ssh/config，也不用系统 ssh。
 *
 * 位置：<dataDir>/ssh-hosts.json     主机列表
 *       <dataDir>/.ssh-store.key     密码加密用的本地密钥（0600）
 *
 * 密码用 AES-256-GCM 加密后再落盘，避免明文躺在 JSON 里。
 * 说明：这是本地静态加密（密钥也在本机），能防止随手翻文件看到密码，
 * 但不是 OS 级钥匙串；如需最高安全，连接时不勾「记住密码」即可。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs'
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto'
import { join } from 'node:path'

const STORE_VERSION = 1

export class SshStore {
  constructor(dataDir) {
    this.dir = dataDir
    this.file = join(dataDir, 'ssh-hosts.json')
    this.keyFile = join(dataDir, '.ssh-store.key')
    this.hosts = []
    this.key = null
    this.load()
  }

  ensureDir() {
    if (!existsSync(this.dir)) mkdirSync(this.dir, { recursive: true })
  }

  /** 本地密钥：首次生成 32 字节随机密钥，之后复用。 */
  ensureKey() {
    if (this.key !== null) return this.key
    this.ensureDir()
    try {
      if (existsSync(this.keyFile)) {
        const raw = readFileSync(this.keyFile)
        if (raw.length === 32) { this.key = raw; return this.key }
      }
    } catch { /* 落到重新生成 */ }
    const key = randomBytes(32)
    try {
      writeFileSync(this.keyFile, key)
      try { chmodSync(this.keyFile, 0o600) } catch { /* Windows 上忽略 */ }
    } catch { /* 写不了就只在内存里用 */ }
    this.key = key
    return key
  }

  encrypt(plain) {
    if (typeof plain !== 'string' || plain === '') return ''
    const key = this.ensureKey()
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const enc = Buffer.concat([cipher.update(plain, 'utf-8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`
  }

  decrypt(payload) {
    if (typeof payload !== 'string' || payload === '') return ''
    if (!payload.startsWith('v1:')) return ''
    const [, ivB64, tagB64, dataB64] = payload.split(':')
    try {
      const key = this.ensureKey()
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'))
      decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
      return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf-8')
    } catch {
      return ''
    }
  }

  load() {
    this.ensureDir()
    if (!existsSync(this.file)) { this.hosts = []; return }
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf-8'))
      const list = Array.isArray(raw?.hosts) ? raw.hosts : []
      this.hosts = list.filter((h) => h !== null && typeof h?.host === 'string' && h.host !== '')
    } catch {
      this.hosts = []
    }
  }

  save() {
    this.ensureDir()
    try {
      writeFileSync(this.file, JSON.stringify({ version: STORE_VERSION, hosts: this.hosts }, null, 2), 'utf-8')
    } catch { /* 写失败不阻塞连接 */ }
  }

  /** 对外暴露的主机信息（不含密码明文）。 */
  list() {
    return this.hosts.map((h) => ({
      alias: h.alias,
      host: h.host,
      port: h.port ?? 22,
      user: h.user ?? '',
      authType: h.authType ?? 'password',
      keyPath: h.keyPath ?? '',
      hasSavedPassword: typeof h.password === 'string' && h.password !== '',
      lastUsed: h.lastUsed ?? null,
    }))
  }

  find(aliasOrHost) {
    if (typeof aliasOrHost !== 'string' || aliasOrHost === '') return null
    return this.hosts.find((h) => h.alias === aliasOrHost)
      ?? this.hosts.find((h) => h.host === aliasOrHost)
      ?? null
  }

  /**
   * 新增或更新主机。
   * body: { alias, host, port, user, authType, password, remember, keyPath }
   */
  upsert(input) {
    const alias = String(input?.alias ?? '').trim()
    const host = String(input?.host ?? '').trim()
    if (host === '') throw new Error('缺少主机地址')
    const name = alias !== '' ? alias : host

    const existing = this.hosts.find((h) => h.alias === name)
    const password = typeof input?.password === 'string' ? input.password : ''
    const remember = input?.remember === true

    const record = {
      alias: name,
      host,
      port: Number(input?.port) || 22,
      user: typeof input?.user === 'string' ? input.user : '',
      authType: input?.authType === 'key' ? 'key' : 'password',
      keyPath: typeof input?.keyPath === 'string' ? input.keyPath : '',
      // remember=false 或没给密码：清掉已存密码
      password: remember && password !== '' ? this.encrypt(password) : (existing?.password && remember ? existing.password : ''),
      lastUsed: existing?.lastUsed ?? null,
    }

    if (existing !== undefined) Object.assign(existing, record)
    else this.hosts.push(record)
    this.save()
    return { alias: name }
  }

  remove(alias) {
    const before = this.hosts.length
    this.hosts = this.hosts.filter((h) => h.alias !== alias)
    if (this.hosts.length !== before) this.save()
    return { removed: before !== this.hosts.length }
  }

  /** 取出可用于连接的凭据（解密密码）。 */
  credentials(aliasOrHost) {
    const rec = this.find(aliasOrHost)
    if (rec === null) return null
    rec.lastUsed = Date.now()
    this.save()
    return {
      alias: rec.alias,
      host: rec.host,
      port: rec.port ?? 22,
      user: rec.user ?? '',
      authType: rec.authType ?? 'password',
      keyPath: rec.keyPath ?? '',
      password: this.decrypt(rec.password ?? ''),
    }
  }
}
