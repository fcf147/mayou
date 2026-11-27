/**
 * 内置 SSH 引擎：用 ssh2（纯 JS 实现）直连远端。
 *
 * 设计原则：完全不依赖系统 SSH。
 *   - 不读 ~/.ssh/config（主机列表由 ssh-store.js 自管）
 *   - 不调用 ssh.exe
 *   - 私钥路径由用户在软件内填写（或直接粘贴私钥内容）
 *
 * 输出写进与本地 PTY 相同的缓冲结构，直接复用 terminal-stream SSE 通道。
 */
import { readFileSync, existsSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'

/** 懒加载 ssh2：只有真正用到 SSH 时才加载。
 *  ssh2 是 CJS 模块，具名导入在纯 Node ESM 下会失败，必须走 default。 */
let ssh2Module = null
async function loadSsh2() {
  if (ssh2Module !== null) return ssh2Module
  const mod = await import('ssh2')
  const pkg = mod.default ?? mod
  ssh2Module = { Client: pkg.Client, Server: pkg.Server }
  return ssh2Module
}

/* ── 私钥读取（路径由用户在软件内提供） ──────────────────────────────── */

/** 读私钥文件内容；支持绝对路径。读不到返回 null。 */
export function readPrivateKey(keyPath) {
  if (typeof keyPath !== 'string' || keyPath === '') return null
  try {
    const abs = isAbsolute(keyPath) ? keyPath : resolve(keyPath)
    if (!existsSync(abs)) return null
    return readFileSync(abs)
  } catch {
    return null
  }
}

/* ── SSH 会话 ──────────────────────────────────────────────────────────── */

let sessionSeq = 0

/**
 * 一条 SSH 会话：建立 TCP+认证，再开一个交互 shell。
 *
 * 输出统一进入 term 结构（与本地终端一致）：
 *   { id, buffer, subscribers:Set<fn>, proc:null, ssh:Client, stream }
 * 这样 terminal-stream、terminal.input、terminal.resize 都能复用。
 */
export class SshSession {
  constructor(info) {
    this.info = info
    this.id = `ssh${++sessionSeq}`
    this.client = null
    this.stream = null
    this.term = { id: this.id, buffer: '', subscribers: new Set(), proc: null, ssh: this, root: '' }
    this.error = null
    this.ready = false
  }

  emit(chunk) {
    if (typeof chunk !== 'string' || chunk === '') return
    this.term.buffer += chunk
    if (this.term.buffer.length > 1024 * 1024) this.term.buffer = this.term.buffer.slice(-512 * 1024)
    for (const fn of this.term.subscribers) {
      try { fn(chunk) } catch { /* 单个订阅者出错不影响其它 */ }
    }
  }

  /**
   * 建立连接并打开 shell。
   * @returns {Promise<{id:string, host:string}>}
   */
  async connect(opts) {
    const { Client } = await loadSsh2()
    const {
      host, port = 22, username, password, privateKeyPath, privateKey, passphrase,
      agent, cols = 80, rows = 24, readyTimeout = 20000,
    } = opts

    if (typeof host !== 'string' || host === '') throw new Error('缺少主机地址')

    const client = new Client()
    this.client = client
    // 兜底：避免连接异常时未捕获的 error 事件带崩进程
    client.on('error', () => {})

    const connectConfig = {
      host,
      port,
      username: username ?? undefined,
      readyTimeout,
      tryKeyboard: true,
      // 首次连接自动接受主机指纹（相当于 StrictHostKeyChecking=accept-new）
      algorithms: undefined,
    }

    let keyBuf = privateKey ?? null
    if (keyBuf === null && typeof privateKeyPath === 'string' && privateKeyPath !== '') {
      keyBuf = readPrivateKey(privateKeyPath)
      if (keyBuf === null) {
        this.emit(`\r\n\x1b[33m[警告] 读不到私钥：${privateKeyPath}，尝试其它认证方式\x1b[0m\r\n`)
      }
    }
    if (keyBuf !== null) connectConfig.privateKey = keyBuf
    if (typeof passphrase === 'string' && passphrase !== '') connectConfig.passphrase = passphrase
    if (typeof password === 'string' && password !== '') connectConfig.password = password
    if (agent !== undefined) connectConfig.agent = agent

    await new Promise((resolve, reject) => {
      let settled = false
      const fail = (err) => {
        if (settled) return
        settled = true
        try { client.end() } catch { /* ignore */ }
        reject(err)
      }

      client.on('ready', () => {
        if (settled) return
        settled = true
        resolve()
      })
      client.on('error', (err) => fail(err))
      client.on('close', () => {
        if (!settled) fail(new Error('连接被关闭'))
      })
      // 需要键盘交互（密码 / OTP）时，用提供的密码应答
      client.on('keyboard-interactive', (_name, _instr, _lang, prompts, finish) => {
        const answers = prompts.map(() => (typeof password === 'string' ? password : ''))
        finish(answers)
      })
      // 首次连接的主机指纹：接受
      client.on('fingerprint', (_hostHash, _fingerprint) => { /* accept */ })

      try {
        client.connect(connectConfig)
      } catch (err) {
        fail(err)
      }
    })

    // 打开交互 shell
    await new Promise((resolve, reject) => {
      client.shell({ term: 'xterm-256color', cols, rows }, (err, stream) => {
        if (err) { reject(err); return }
        this.stream = stream
        this.ready = true

        stream.on('data', (data) => this.emit(data.toString('utf-8')))
        stream.stderr?.on('data', (data) => this.emit(data.toString('utf-8')))
        stream.on('close', () => {
          this.emit('\r\n\x1b[90m[连接已关闭]\x1b[0m\r\n')
          try { client.end() } catch { /* ignore */ }
        })

        resolve()
      })
    })

    client.on('close', () => {
      this.ready = false
      if (this.term.subscribers.size > 0) this.emit('\r\n\x1b[90m[连接已断开]\x1b[0m\r\n')
    })

    return { id: this.id, host }
  }

  write(data) {
    if (this.stream === null) return false
    try { this.stream.write(data); return true } catch { return false }
  }

  resize(cols, rows) {
    if (this.stream === null) return false
    try { this.stream.setWindow(rows, cols, 0, 0); return true } catch { return false }
  }

  close() {
    try { this.stream?.close() } catch { /* ignore */ }
    try { this.client?.end() } catch { /* ignore */ }
    this.ready = false
    this.term.subscribers.clear()
  }
}
