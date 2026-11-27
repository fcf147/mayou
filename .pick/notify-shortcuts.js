/* ─────────────────────── 61-notify-shortcuts.js ─────────────────────── */
/**
 * 61-notify-shortcuts：系统通知 + 全局快捷键。
 *
 * 通知：走主进程 Notification（preload 暴露 __notify）。
 *       类型根据设置 notifications.{agentDone,errors,permission,sound} 决定是否发。
 *       Web 环境下退化为浏览器的 Notification API；都不可用时静默。
 *
 * 快捷键：设置里存的是可读字符串（'Ctrl+N' / 'F1' / 'Shift+Alt+F'）。
 *         这里做归一化匹配，全局 keydown 捕获。
 *         在输入框/编辑器里打字时不拦截（除非组合键带 Ctrl/Meta/Alt）。
 */

/** 把 'Ctrl+Shift+K' 解析成规范化的键描述。 */
function gufaParseKeybind(text) {
  const raw = String(text ?? '').trim()
  if (raw === '') return null
  const parts = raw.split('+').map((p) => p.trim().toLowerCase()).filter((p) => p !== '')
  if (parts.length === 0) return null
  const mods = { ctrl: false, shift: false, alt: false, meta: false }
  let key = ''
  for (const p of parts) {
    if (p === 'ctrl' || p === 'control' || p === 'cmdorctrl') mods.ctrl = true
    else if (p === 'shift') mods.shift = true
    else if (p === 'alt' || p === 'option') mods.alt = true
    else if (p === 'meta' || p === 'cmd' || p === 'command' || p === 'win') mods.meta = true
    else key = p
  }
  if (key === '') return null
  return { ...mods, key }
}

/** 键盘事件是否匹配某个 keybind。 */
function gufaMatchKeybind(event, bind) {
  if (bind === null) return false
  if (event.ctrlKey !== bind.ctrl) return false
  if (event.shiftKey !== bind.shift) return false
  if (event.altKey !== bind.alt) return false
  if (event.metaKey !== bind.meta) return false
  const key = String(event.key ?? '').toLowerCase()
  if (bind.key === key) return true
  // 别名：escape/esc、space/␣、enter/return、方向键
  const alias = {
    esc: 'escape', return: 'enter', space: ' ', spacebar: ' ',
    up: 'arrowup', down: 'arrowdown', left: 'arrowleft', right: 'arrowright',
    del: 'delete', ins: 'insert', plus: '+',
  }
  const want = alias[bind.key] ?? bind.key
  const got = alias[key] ?? key
  return want === got
}

/**
 * 发系统通知。
 * @param {'agentDone'|'errors'|'permission'} kind
 * @param {string} title
 * @param {string} body
 */
G.notify = async function notify(kind, title, body) {
  try {
    // 按设置决定是否发送
    const enabled = G.getSetting?.(`notifications`, kind, true) !== false
    if (!enabled) return { ok: false, reason: 'disabled' }
    const silent = G.getSetting?.('notifications', 'sound', false) !== true

    // 桌面壳：走主进程 Notification
    if (typeof window.__notify === 'function') {
      return await window.__notify({ title: title ?? '古法编程', body: body ?? '', silent })
    }
    // 浏览器：Notification API
    if (typeof Notification === 'function') {
      if (Notification.permission === 'granted') {
        new Notification(title ?? '古法编程', { body: body ?? '', silent })
        return { ok: true }
      }
      if (Notification.permission !== 'denied') {
        const perm = await Notification.requestPermission()
        if (perm === 'granted') {
          new Notification(title ?? '古法编程', { body: body ?? '', silent })
          return { ok: true }
        }
      }
    }
    return { ok: false, reason: 'unsupported' }
  } catch (error) {
    return { ok: false, reason: String(error) }
  }
}

/**
 * 安装全局快捷键。
 * @param {object} handlers { sendMessage, newChat, commandPalette, goToFile, formatDocument }
 * @returns {() => void} 卸载器
 */
G.installShortcuts = function installShortcuts(handlers) {
  if (typeof window === 'undefined') return () => {}

  const bindings = () => {
    const s = G.settingsCache?.shortcuts ?? {}
    return {
      sendMessage: gufaParseKeybind(s.sendMessage),
      newChat: gufaParseKeybind(s.newChat),
      commandPalette: gufaParseKeybind(s.commandPalette),
      goToFile: gufaParseKeybind(s.goToFile),
      formatDocument: gufaParseKeybind(s.formatDocument),
    }
  }

  const onKeyDown = (event) => {
    try {
      // 正在录入快捷键时不拦截
      if (document.body.hasAttribute('data-gufa-capturing-key')) return

      const binds = bindings()
      // 纯字母/功能键在输入区里不拦截，避免影响打字
      const target = event.target
      const inEditable = target !== null && target !== undefined && (
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'
        || target.isContentEditable === true
        || (typeof target.closest === 'function' && target.closest('.monaco-editor, .xterm') !== null)
      )

      for (const [name, bind] of Object.entries(binds)) {
        if (!gufaMatchKeybind(event, bind)) continue
        // 裸键（无修饰）在可编辑区不触发
        const hasMod = bind.ctrl || bind.alt || bind.meta
        if (inEditable && !hasMod) continue
        const fn = handlers?.[name]
        if (typeof fn !== 'function') continue
        event.preventDefault()
        event.stopPropagation()
        fn()
        return
      }
    } catch { /* ignore */ }
  }

  window.addEventListener('keydown', onKeyDown, true)
  return () => window.removeEventListener('keydown', onKeyDown, true)
}

/** 把键盘事件转成可读的快捷键字符串（设置页录入用）。 */
G.eventToKeybind = function eventToKeybind(event) {
  const parts = []
  if (event.ctrlKey) parts.push('Ctrl')
  if (event.altKey) parts.push('Alt')
  if (event.shiftKey) parts.push('Shift')
  if (event.metaKey) parts.push('Meta')
  const key = String(event.key ?? '')
  // 只按修饰键时返回空，等待真正的键
  if (key === 'Control' || key === 'Shift' || key === 'Alt' || key === 'Meta') return ''
  const named = {
    ' ': 'Space', Escape: 'Esc', ArrowUp: 'Up', ArrowDown: 'Down',
    ArrowLeft: 'Left', ArrowRight: 'Right', Enter: 'Enter', Backspace: 'Backspace',
    Delete: 'Delete', Tab: 'Tab',
  }
  const main = named[key] ?? (key.length === 1 ? key.toUpperCase() : key)
  parts.push(main)
  return parts.join('+')
}
