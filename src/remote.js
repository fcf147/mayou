/**
 * 远程工作区：把 SSH 主机的目录当作工作区使用。
 *
 * 复用 ssh2 的 SFTP 通道（已随 helpers.cjs 打包），
 * 提供与本地 fs.* 对齐的接口，让前端文件树/编辑器可以复用同一套逻辑：
 *   remote.connect  / remote.disconnect / remote.status
 *   remote.list     / remote.read / remote.write / remote.stat
 *   remote.upload   / remote.download（本地 ↔ 远端）
 *
 * 会话按 sessionId 隔离；断开后自动清理 SFTP 通道。
 */
import { createReadStream, createWriteStream, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'

let loadSsh2Promise = null
async function loadSsh2() {
  if (loadSsh2Promise === null) {
    loadSsh2Promise = import('ssh2').then((mod) => (mod.default ?? mod))
  }
  return loadSsh2Promise
}

/** 把 Windows 本地路径转成远端 POSIX 路径（统一用 / 分隔）。 */
function toRemotePath(p) {
  const s = String(p ?? '').replace(/\\/g, '/')
  return s.startsWith('/') ? s : '/' + s
}

function joinRemote(base, rel) {
  const b = toRemotePath(base)
  const r = toRemotePath(rel)
  return posix.normalize(posix.join(b === '/' ? '' : b, r === '/' ? '' : r)) || '/'
}

export class RemoteWorkspace {
  constructor() {
    this.sessions = new Map()
    this.seq = 0
  }

  status() {
    return {
      active: Array.from(this.sessions.entries()).map(([id, s]) => ({
        id,
        host: s.info.host,
        port: s.info.port ?? 22,
        username: s.info.username ?? '',
        root: s.root,
        connected: s.ready === true,
      })),
    }
  }

  get(sessionId) {
    const s = this.sessions.get(sessionId)
    if (s === undefined) throw Object.assign(new Error('远程会话不存在'), { code: 'NO_SESSION' })
    return s
  }

  async connect(info) {
    const { Client } = await loadSsh2()
    const host = String(info?.host ?? '').trim()
    if (host === '') throw Object.assign(new Error('缺少主机地址'), { code: 'EINVAL' })

    const client = new Client()
    client.on('error', () => {}) // 兜底：避免连接异常崩进程

    const cfg = {
      host,
      port: Number(info.port) || 22,
      username: info.username ?? undefined,
      readyTimeout: Number(info.readyTimeout) || 20000,
      tryKeyboard: true,
    }
    if (typeof info.password === 'string' && info.password !== '') cfg.password = info.password
    if (typeof info.privateKey === 'string' && info.privateKey !== '') cfg.privateKey = info.privateKey
    if (typeof info.passphrase === 'string' && info.passphrase !== '') cfg.passphrase = info.passphrase

    await new Promise((resolve, reject) => {
      let settled = false
      const fail = (err) => {
        if (settled) return
        settled = true
        try { client.end() } catch { /* ignore */ }
        reject(err)
      }
      client.once('ready', () => { if (!settled) { settled = true; resolve() } })
      client.once('error', fail)
      client.connect(cfg)
    })

    const sftp = await new Promise((resolve, reject) => {
      client.sftp((err, stream) => err ? reject(err) : resolve(stream))
    })

    const id = `remote${++this.seq}`
    const root = toRemotePath(info.root ?? '/')
    const session = { id, client, sftp, root, info: { host, port: cfg.port, username: cfg.username }, ready: true }
    this.sessions.set(id, session)
    return {
      id,
      root,
      host,
      username: cfg.username ?? '',
    }
  }

  disconnect(sessionId) {
    const s = this.sessions.get(sessionId)
    if (s !== undefined) {
      try { s.sftp?.end() } catch { /* ignore */ }
      try { s.client?.end() } catch { /* ignore */ }
      this.sessions.delete(sessionId)
    }
    return { ok: true }
  }

  dispose() {
    for (const id of Array.from(this.sessions.keys())) this.disconnect(id)
  }

  /** 列目录：与 fs.list 对齐返回 { entries:[{name,path,kind}] } */
  async list(sessionId, rel) {
    const s = this.get(sessionId)
    const abs = joinRemote(s.root, rel ?? '')
    const items = await new Promise((resolve, reject) => {
      s.sftp.readdir(abs, (err, list) => err ? reject(err) : resolve(list ?? []))
    })
    const entries = items
      .filter((it) => it.filename !== '.' && it.filename !== '..')
      .map((it) => {
        const mode = it.attrs?.mode ?? 0
        const isDir = (mode & 0o170000) === 0o040000
        const childRel = rel === '' || rel === '/'
          ? it.filename
          : String(rel).replace(/\/+$/, '') + '/' + it.filename
        return { name: it.filename, path: childRel, kind: isDir ? 'dir' : 'file', size: it.attrs?.size ?? 0 }
      })
    entries.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1))
    return { entries }
  }

  /** 读文件（文本）。 */
  async read(sessionId, rel) {
    const s = this.get(sessionId)
    const abs = joinRemote(s.root, rel ?? '')
    const buf = await new Promise((resolve, reject) => {
      const chunks = []
      const stream = s.sftp.createReadStream(abs)
      stream.on('data', (c) => chunks.push(c))
      stream.on('error', reject)
      stream.on('end', () => resolve(Buffer.concat(chunks)))
    })
    if (buf.length > 8 * 1024 * 1024) {
      return { path: rel, content: '', tooLarge: true, language: 'plaintext' }
    }
    return { path: rel, content: buf.toString('utf8'), language: 'plaintext', size: buf.length }
  }

  /** 写文件（文本）。 */
  async write(sessionId, rel, content) {
    const s = this.get(sessionId)
    const abs = joinRemote(s.root, rel ?? '')
    await new Promise((resolve, reject) => {
      const stream = s.sftp.createWriteStream(abs)
      stream.on('error', reject)
      stream.on('close', resolve)
      stream.end(String(content ?? ''), 'utf8')
    })
    return { ok: true, path: rel }
  }

  async stat(sessionId, rel) {
    const s = this.get(sessionId)
    const abs = joinRemote(s.root, rel ?? '')
    const st = await new Promise((resolve, reject) => {
      s.sftp.stat(abs, (err, stat) => err ? reject(err) : resolve(stat))
    })
    return { exists: true, isDirectory: (st.mode & 0o170000) === 0o040000, size: st.size, mtime: st.mtime }
  }
}
