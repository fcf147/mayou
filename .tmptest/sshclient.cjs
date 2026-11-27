const { Client } = require('ssh2')
const c = new Client()
c.on('ready', () => {
  console.log('READY 认证成功')
  c.shell({ term: 'xterm-256color', cols: 80, rows: 24 }, (err, stream) => {
    if (err) { console.log('shell err', err.message); process.exit(1) }
    let buf = ''
    stream.on('data', (d) => {
      buf += d.toString()
      if (buf.includes('ready')) {
        stream.write('hello-ssh\r')
        setTimeout(() => {
          console.log('OUTPUT:', JSON.stringify(buf))
          console.log('ECHO_OK:', buf.includes('ECHO: hello-ssh'))
          stream.end(); c.end(); process.exit(0)
        }, 1200)
      }
    })
  })
})
c.on('error', (e) => { console.log('CONNECT ERROR:', e.message); process.exit(1) })
c.connect({ host: '127.0.0.1', port: 2222, username: 'test', password: 'test' })
