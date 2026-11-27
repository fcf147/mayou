/**
 * 用 ssh2 内置 Server 起一个本地测试 SSH 服务器，用来验证内置 SSH 客户端实现。
 *
 * 只在开发/自测时使用，不参与发布包。
 *
 * 用法：node scripts/test-ssh-server.mjs [port]
 *   - 用户名任意，密码 test
 *   - 也接受任意私钥（不校验，只为跑通握手）
 *   - 提供的 shell 会回显命令，便于验证双向交互
 */
import { createServer } from 'node:net'
import { readFileSync, existsSync } from 'node:fs'
import { generateKeyPairSync } from 'node:crypto'
import ssh2 from 'ssh2'

const { Client, Server } = ssh2

const port = Number(process.argv[2] ?? 2222)

// 生成一次性主机密钥
const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
})

const server = new Server({ hostKeys: [privateKey] }, (client) => {
  client.on('error', () => {})
  client.on('authentication', (ctx) => {
    // 接受任意用户名 + 密码 test（也接受公钥，方便测密钥路径）
    if (ctx.method === 'password' && ctx.password === 'test') return ctx.accept()
    if (ctx.method === 'publickey') return ctx.accept()
    if (ctx.method === 'none') return ctx.accept()
    return ctx.reject(['password', 'publickey'])
  })

  client.on('ready', () => {
    client.on('session', (accept) => {
      const session = accept()
      session.on('pty', (acceptPty) => acceptPty?.())
      session.on('shell', (acceptShell) => {
        const stream = acceptShell()
        stream.write('TEST-SSH-SERVER ready\r\n$ ')
        let line = ''
        stream.on('data', (data) => {
          for (const ch of data.toString()) {
            if (ch === '\r' || ch === '\n') {
              const cmd = line.trim()
              line = ''
              if (cmd === 'exit') { stream.write('bye\r\n'); stream.exit(0); stream.end(); return }
              stream.write(`\r\nECHO: ${cmd}\r\n$ `)
            } else if (ch === '\x7f') {
              line = line.slice(0, -1)
            } else {
              line += ch
            }
          }
        })
      })
      session.on('window-change', (acceptChange) => acceptChange?.())
    })
  })
})

server.listen(port, '127.0.0.1', () => {
  console.log(`测试 SSH 服务器已启动 127.0.0.1:${port}（用户名任意，密码 test）`)
})
