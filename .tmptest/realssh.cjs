const ssh2 = require('ssh2')
const { Client } = ssh2.default ?? ssh2
const c = new Client()
let done = false
const finish = (msg) => { if (done) return; done = true; console.log(msg); try { c.end() } catch {} ; process.exit(0) }

c.on('ready', () => {
  console.log('✓ 认证成功')
  c.shell({ term: 'xterm-256color', cols: 100, rows: 30 }, (err, stream) => {
    if (err) return finish('shell 失败: ' + err.message)
    let buf = ''
    stream.on('data', (d) => {
      buf += d.toString()
      if (buf.length > 30 && !buf.includes('__SENT__')) {
        buf += '__SENT__'
        stream.write('echo BUILTIN_SSH_OK; whoami; uname -a\r')
      }
      if (buf.includes('BUILTIN_SSH_OK')) {
        if (!buf.includes('__DONE__')) {
          buf += '__DONE__'
          setTimeout(() => finish('=== 输出 ===\n' + buf.replace(/__SENT__|__DONE__/g,'').slice(0, 900)), 1500)
        }
      }
    })
    stream.stderr && stream.stderr.on('data', (d) => { buf += d.toString() })
  })
})
c.on('error', (e) => finish('✗ 连接失败: ' + e.message))
setTimeout(() => finish('超时'), 30000)
c.connect({ host: '192.168.145.128', port: 22, username: 'root', password: 'pe@123@123', readyTimeout: 20000, tryKeyboard: true })
c.on('keyboard-interactive', (_n,_i,_l,prompts,finish2) => finish2(prompts.map(()=>'pe@123@123')))
