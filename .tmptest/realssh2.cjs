const ssh2 = require('ssh2')
const { Client } = ssh2.default ?? ssh2
const c = new Client()
let buf = ''
let phase = 0
const finish = () => { console.log('=== 关键输出 ==='); 
  for (const line of buf.split('\n')) {
    if (/BUILTIN_SSH_OK|^root$|Linux .*x86_64|pe-vmware/.test(line.trim())) console.log('  '+line.trim().slice(0,110))
  }
  try { c.end() } catch {}; process.exit(0) }

c.on('ready', () => {
  c.shell({ term: 'xterm-256color', cols: 100, rows: 30 }, (err, stream) => {
    if (err) { console.log('shell err', err.message); process.exit(1) }
    stream.on('data', (d) => {
      buf += d.toString()
      if (phase === 0 && buf.includes('#')) { phase = 1; setTimeout(() => stream.write('echo BUILTIN_SSH_OK; whoami; uname -s\r'), 800) }
    })
    setTimeout(finish, 9000)
  })
})
c.on('error', (e) => { console.log('ERR', e.message); process.exit(1) })
c.connect({ host: '192.168.145.128', port: 22, username: 'root', password: 'pe@123@123', readyTimeout: 20000, tryKeyboard: true })
c.on('keyboard-interactive', (_n,_i,_l,prompts,fin) => fin(prompts.map(()=>'pe@123@123')))
