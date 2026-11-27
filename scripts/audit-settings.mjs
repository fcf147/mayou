/**
 * 设置生效性验证：逐项改设置，检查界面/编辑器/终端是否真的变化。
 *
 * 用法: node scripts/audit-settings.mjs [port]
 */
const port = Number(process.argv[2] ?? 0)
const base = `http://127.0.0.1:${port}`

const results = []

async function api(method, body = {}) {
  const r = await fetch(`${base}/api/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return r.json()
}

/** 通过 CDP 在页面里求值。 */
async function evalInPage(expr) {
  const list = await fetch(`http://127.0.0.1:9333/json/list`).then((r) => r.json())
  const page = list.find((t) => t.type === 'page')
  if (page === undefined) throw new Error('没有页面')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { try { ws.close() } catch { /* ignore */ } reject(new Error('CDP 超时')) }, 15000)
    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }))
    })
    ws.addEventListener('message', (e) => {
      const msg = JSON.parse(e.data)
      if (msg.id !== 1) return
      clearTimeout(timer)
      ws.close()
      if (msg.result?.exceptionDetails) reject(new Error(JSON.stringify(msg.result.exceptionDetails.exception?.description ?? '').slice(0, 120)))
      else resolve(msg.result?.result?.value)
    })
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('ws error')) })
  })
}

/**
 * 一项检查：改设置 → 观察某处是否变化 → 还原
 * @param {string} label
 * @param {string} section
 * @param {object} patch
 * @param {string} probe  返回页面里读到的值（JS 表达式）
 * @param {(before, after) => boolean} changed
 */
async function checkEffect(label, section, patch, probe, changed) {
  try {
    // 记下原值
    const orig = await api('settings.get', { section })
    const origValues = orig?.value?.values ?? {}

    const before = await evalInPage(probe)
    await api('settings.update', { section, patch })
    await evalInPage('window.__GUFA_CODE__.G.applySettings(window.__GUFA_CODE__.G.__gufaMonacoRef, window.__GUFA_CODE__.G.__gufaTermRef)')
    await new Promise((r) => setTimeout(r, 500))
    const after = await evalInPage(probe)

    // 还原
    await api('settings.update', { section, patch: Object.fromEntries(Object.keys(patch).map((k) => [k, origValues[k]])) })
    await evalInPage('window.__GUFA_CODE__.G.applySettings(window.__GUFA_CODE__.G.__gufaMonacoRef, window.__GUFA_CODE__.G.__gufaTermRef)')

    const ok = changed(before, after)
    results.push({ label, ok, before: JSON.stringify(before), after: JSON.stringify(after) })
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(30)} ${ok ? '' : `before=${JSON.stringify(before)} after=${JSON.stringify(after)}`}`)
  } catch (error) {
    results.push({ label, ok: false, error: error.message })
    console.log(`  FAIL  ${label.padEnd(30)} ${error.message}`)
  }
}

console.log(`设置生效性验证: ${base}\n`)

/* 外观 */
console.log('[外观]')
await checkEffect(
  'theme → 页面底色',
  'appearance', { theme: 'light' },
  `getComputedStyle(document.body).backgroundColor`,
  (a, b) => a !== b,
)
await checkEffect(
  'accent → --gufa-accent',
  'appearance', { accent: '#00aa88' },
  `getComputedStyle(document.documentElement).getPropertyValue('--gufa-accent').trim()`,
  (a, b) => String(a) !== String(b),
)
await checkEffect(
  'fontSize → --gufa-font-base',
  'appearance', { fontSize: 16 },
  `getComputedStyle(document.documentElement).getPropertyValue('--gufa-font-base').trim()`,
  (a, b) => String(a) !== String(b),
)
await checkEffect(
  'density → data-gufa-density',
  'appearance', { density: 'compact' },
  `document.documentElement.getAttribute('data-gufa-density')`,
  (a, b) => a !== b,
)

/* 编辑器（需要 Monaco 已加载） */
console.log('\n[编辑器]')
const monacoReady = await evalInPage('!!(window.__GUFA_CODE__?.G?.__gufaMonacoRef?.editor)')
if (monacoReady !== true) {
  console.log('  SKIP  编辑器项（Monaco 未加载，先打开一个文件）')
} else {
  await checkEffect(
    'editor.fontSize → Monaco',
    'editor', { fontSize: 17 },
    `(function(){var r=window.__GUFA_CODE__.G.__gufaMonacoRef;return r.editor.getOption(r.monaco.editor.EditorOption.fontSize)})()`,
    (a, b) => Number(a) !== Number(b),
  )
  await checkEffect(
    'editor.lineHeight → Monaco',
    'editor', { lineHeight: 2.0 },
    `(function(){var r=window.__GUFA_CODE__.G.__gufaMonacoRef;return r.editor.getOption(r.monaco.editor.EditorOption.lineHeight)})()`,
    (a, b) => Number(a) !== Number(b),
  )
  await checkEffect(
    'editor.tabSize → Monaco',
    'editor', { tabSize: 6 },
    `(function(){var r=window.__GUFA_CODE__.G.__gufaMonacoRef;return r.editor.getOption(r.monaco.editor.EditorOption.tabSize)})()`,
    (a, b) => Number(a) !== Number(b),
  )
  await checkEffect(
    'editor.wordWrap → Monaco',
    'editor', { wordWrap: 'on' },
    `(function(){var r=window.__GUFA_CODE__.G.__gufaMonacoRef;return r.editor.getOption(r.monaco.editor.EditorOption.wordWrap)})()`,
    (a, b) => String(a) !== String(b),
  )
  await checkEffect(
    'editor.minimap → Monaco',
    'editor', { minimap: false },
    `(function(){var r=window.__GUFA_CODE__.G.__gufaMonacoRef;return r.editor.getOption(r.monaco.editor.EditorOption.minimap).enabled})()`,
    (a, b) => Boolean(a) !== Boolean(b),
  )
  await checkEffect(
    'editor.lineNumbers → Monaco',
    'editor', { lineNumbers: false },
    `(function(){var r=window.__GUFA_CODE__.G.__gufaMonacoRef;return r.editor.getOption(r.monaco.editor.EditorOption.lineNumbers).renderType})()`,
    (a, b) => String(a) !== String(b),
  )
  await checkEffect(
    'editor.renderWhitespace → Monaco',
    'editor', { renderWhitespace: 'all' },
    `(function(){var r=window.__GUFA_CODE__.G.__gufaMonacoRef;return r.editor.getOption(r.monaco.editor.EditorOption.renderWhitespace)})()`,
    (a, b) => String(a) !== String(b),
  )
}

/* 终端 */
console.log('\n[终端]')
const termReady = await evalInPage('!!(window.__GUFA_CODE__?.G?.__gufaTermRef)')
if (termReady !== true) {
  console.log('  SKIP  终端项（终端未打开）')
} else {
  await checkEffect(
    'terminal.fontSize → xterm',
    'terminal', { fontSize: 16 },
    `window.__GUFA_CODE__.G.__gufaTermRef.options.fontSize`,
    (a, b) => Number(a) !== Number(b),
  )
}

/* 汇总 */
const pass = results.filter((r) => r.ok).length
const fail = results.length - pass
console.log(`\n通过 ${pass}，失败 ${fail}`)
if (fail > 0) {
  console.log('\n未生效的设置项：')
  for (const r of results.filter((x) => !x.ok)) {
    console.log(`  - ${r.label}${r.error ? `（${r.error}）` : ''}`)
  }
  process.exit(1)
}
