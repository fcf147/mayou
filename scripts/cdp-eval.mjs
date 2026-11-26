/**
 * 通过 CDP 连上正在运行的 Electron 窗口，在真实渲染进程里求值。
 * 用途：验证 preload 桥（window.__pickDirectory）等只在 Electron 里存在的对象。
 *
 * 用法：node scripts/cdp-eval.mjs "<js expression>" [port]
 */
const port = Number(process.argv[3] ?? 9333)
const expression = process.argv[2] ?? '1+1'

const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json())
const page = list.find((t) => t.type === 'page')
if (page === undefined) {
  console.error('没有找到 page 目标')
  process.exit(1)
}

const ws = new WebSocket(page.webSocketDebuggerUrl)

const result = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('CDP 超时')), 20000)
  ws.addEventListener('open', () => {
    ws.send(JSON.stringify({
      id: 1,
      method: 'Runtime.evaluate',
      params: { expression, awaitPromise: true, returnByValue: true },
    }))
  })
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data)
    if (msg.id !== 1) return
    clearTimeout(timer)
    ws.close()
    if (msg.error) reject(new Error(JSON.stringify(msg.error)))
    else resolve(msg.result)
  })
  ws.addEventListener('error', (e) => { clearTimeout(timer); reject(e) })
})

if (result.exceptionDetails) {
  console.error('求值异常:', JSON.stringify(result.exceptionDetails.exception ?? result.exceptionDetails))
  process.exit(2)
}
console.log(JSON.stringify({ url: page.url, value: result.result?.value }, null, 2))
