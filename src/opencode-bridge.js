/**
 * opencode ACP 桥（移植自 opencode-full/codebuddy-adapter/src/acp-bridge.ts）。
 *
 * 纯 Node ESM：spawn `opencode acp`，手写 JSON-RPC over stdio，
 * 把 ACP session/update 映射为 chat.stream 兼容的 SSE 帧：
 *   { type: 'thinking' } / { type: 'delta', text } / { type: 'done' } / { type: 'error', message }
 *
 * 不 import host/context.js —— 便于在 Node 里直接单测（沿用 host/chat.js 的约定）。
 *
 * 契约依据：opencode-full v2.4.1 packages/cli/src/acp/* 与
 * codebuddy/spike/*.ndjson（A2–A7 真实录制帧）。
 */

import { spawn } from 'node:child_process'
import { existsSync, readFileSync, mkdirSync, copyFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { mapSessionUpdate, mapPermissionRequest } from './domain-event.js'

/** MSYS 风格路径（/d/...）转成 Windows 原生路径（D:\...），否则原生 exe 的 spawn 找不到。 */
function toNativePath(p) {
  if (process.platform !== 'win32' || typeof p !== 'string') return p
  const m = /^\/([a-zA-Z])\/(.*)$/.exec(p)
  if (m !== null) return `${m[1].toUpperCase()}:\\${m[2].replace(/\//g, '\\')}`
  return p
}

/**
 * 把 ACP 的一条 session/update 映射为 0..N 个 SSE 帧。
 *
 * 走反腐层：ACP 原生 update → DomainEvent → SSE 帧。
 * 桥和上层都不直接消费 ACP 类型，OpenCode 契约变了只改 domain-event.js。
 */
export function updateToFrames(update, toolNames = null) {
  if (update === null || typeof update !== 'object') return []
  const event = mapSessionUpdate('', update)
  switch (event.type) {
    case 'TextDelta':
      return event.text === '' ? [] : [{ type: 'delta', text: event.text }]
    case 'ThoughtDelta':
      return [{ type: 'thinking' }]
    case 'ToolCallStarted':
      if (toolNames !== null) toolNames.set(event.callId, event.name)
      return [{ type: 'tool_status', callId: event.callId, name: event.name, status: 'running' }]
    case 'ToolCallCompleted': {
      const resolvedName = event.name !== '' ? event.name
        : (toolNames !== null ? (toolNames.get(event.callId) ?? '') : '')
      const frames = [{ type: 'tool_status', callId: event.callId, name: resolvedName, status: event.status }]
      // 只有完成的编辑类工具才发 file_edit 帧
      if (event.status === 'completed' && Array.isArray(event.diffs) && event.diffs.length > 0) {
        for (const d of event.diffs) {
          frames.push({
            type: 'file_edit',
            path: d.path,
            oldText: d.oldText,
            newText: d.newText,
            tool: resolvedName,
          })
        }
      }
      return frames
    }
    case 'Ignored':
      // config_option_update / available_commands_update 等暂无 UI 需求，静默跳过。
      return []
    default:
      return []
  }
}

/** 把 prompt 的 stopReason 映射为终止帧。 */
export function stopReasonToFrame(stopReason) {
  if (stopReason === 'cancelled' || stopReason === 'refusal' || stopReason === 'error') {
    return { type: 'error', message: `opencode 会话结束：${stopReason}`, code: 'OPENCODE_STOP' }
  }
  return { type: 'done' }
}

/**
 * 启动一次 opencode acp 会话并推送 prompt。
 *
 * @param {object} options
 * @param {string} options.bin                opencode 可执行文件
 * @param {string[]} [options.prefixArgs]     前置参数（如 ['bash', shim]）
 * @param {string} options.cwd                工作目录
 * @param {string} options.prompt             用户输入
 * @param {(frame: object) => void} options.onFrame  SSE 帧回调
 * @param {(request: { id: number, toolCall: object, options: object[] }) => Promise<string>} [options.onPermission]
 *        权限决策回调，返回 'once' | 'always' | 'reject'；不传则默认 'reject'
 * @param {AbortSignal} [options.signal]      取消信号
 * @returns {Promise<{ stopReason: string }>}
 */
export function runOpencodePrompt(options) {
  const { bin, prefixArgs = [], cwd, prompt, onFrame, onPermission, signal, embeddedConfig } = options
  const mcpServersArg = options.mcpServers

  // 单文件 exe 在某些受限环境里不能写系统 Temp / 用户目录，
  // 而 opencode 启动时要写日志和状态。把它的 HOME 指到工作区内，彻底避开。
  const childEnv = { ...process.env }
  try {
    const isolatedHome = toNativePath(join(cwd, '.codebuddy-home'))
    mkdirSync(isolatedHome, { recursive: true })
    childEnv.HOME = isolatedHome
    childEnv.USERPROFILE = isolatedHome
    childEnv.XDG_DATA_HOME = toNativePath(join(isolatedHome, 'data'))
    childEnv.XDG_CONFIG_HOME = toNativePath(join(isolatedHome, 'config'))
    childEnv.XDG_STATE_HOME = toNativePath(join(isolatedHome, 'state'))
    // opencode 的 provider 配置原本在用户 HOME；拷进隔离 HOME 以免丢失。
    try {
      let copied = false
      // 优先用编译期内嵌的配置（单文件 exe 不依赖用户目录）
      if (embeddedConfig !== null && embeddedConfig !== '') {
        const dstDir = join(isolatedHome, '.config', 'opencode')
        mkdirSync(dstDir, { recursive: true })
        writeFileSync(join(dstDir, 'opencode.json'), embeddedConfig, 'utf-8')
        childEnv.OPENCODE_CONFIG = toNativePath(join(dstDir, 'opencode.json'))
        copied = true
      }
      if (!copied) {
        const realHome = process.env.USERPROFILE ?? process.env.HOME
        if (typeof realHome === 'string' && realHome !== '') {
          const srcCfg = join(realHome, '.config', 'opencode', 'opencode.json')
          if (existsSync(srcCfg)) {
            const dstDir = join(isolatedHome, '.config', 'opencode')
            mkdirSync(dstDir, { recursive: true })
            const dstCfg = join(dstDir, 'opencode.json')
            copyFileSync(srcCfg, dstCfg)
            childEnv.OPENCODE_CONFIG = toNativePath(dstCfg)
          }
        }
      }
    } catch {
      /* 拷贝失败就用隔离 HOME 的空配置 */
    }
  } catch {
    /* 无法创建就沿用默认环境 */
  }

  const child = spawn(bin, [...prefixArgs, 'acp'], { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: childEnv })
  let buffer = ''
  let nextId = 0
  const pending = new Map()
  let thinkingSent = false
  let settled = false

  const send = (frame) => {
    if (frame.type === 'thinking' && thinkingSent) return
    if (frame.type === 'thinking') thinkingSent = true
    try { onFrame(frame) } catch { /* 客户端断开 */ }
  }

  const toolNames = new Map()
  const emitUpdate = (update) => {
    for (const frame of updateToFrames(update, toolNames)) send(frame)
  }

  const handleLine = (line) => {
    let message
    try { message = JSON.parse(line) } catch { return }
    if (typeof message.id === 'number' && ('result' in message || 'error' in message)) {
      const slot = pending.get(message.id)
      if (slot !== undefined) {
        pending.delete(message.id)
        if (message.error !== undefined) slot.reject(new Error(message.error.message ?? 'ACP error'))
        else slot.resolve(message.result)
      }
      return
    }
    if (message.method === 'session/update') {
      const params = message.params !== null && typeof message.params === 'object' ? message.params : {}
      emitUpdate(params.update)
      return
    }
    if (message.method === 'session/request_permission') {
      // 审批：走反腐层把 ACP params 转成 PermissionRequested，再交给上层（IDE 弹窗）。
      const id = typeof message.id === 'number' ? message.id : 0
      const params = message.params !== null && typeof message.params === 'object' ? message.params : {}
      const event = mapPermissionRequest('', params)
      const decide = typeof onPermission === 'function'
        ? Promise.resolve(onPermission({
            id,
            toolCall: { name: event.name, toolCallId: event.callId, content: event.diff, rawInput: event.rawInput },
            options: event.options.map((optionId) => ({ optionId })),
          }))
        : Promise.resolve('reject')
      void decide.then((optionId) => {
        const choice = optionId === 'once' || optionId === 'always' ? optionId : 'reject'
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, result: { outcome: { outcome: 'selected', optionId: choice } } })}\n`)
      }).catch(() => {
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, result: { outcome: { outcome: 'selected', optionId: 'reject' } } })}\n`)
      })
    }
  }

  let stderrBuf = ''
  child.stderr.setEncoding('utf-8')
  child.stderr.on('data', (chunk) => { stderrBuf += chunk })

  child.stdout.setEncoding('utf-8')
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    let nl = buffer.indexOf('\n')
    while (nl >= 0) {
      const line = buffer.slice(0, nl).trim()
      buffer = buffer.slice(nl + 1)
      if (line !== '') handleLine(line)
      nl = buffer.indexOf('\n')
    }
  })

  const request = (method, params) => {
    const id = ++nextId
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })
  }

  const abort = () => {
    if (settled) return
    settled = true
    try { child.kill() } catch { /* ignore */ }
  }
  if (signal !== undefined && signal !== null) {
    if (signal.aborted) abort()
    else if (typeof signal.addEventListener === 'function') signal.addEventListener('abort', abort, { once: true })
  }

  return (async () => {
    try {
      await request('initialize', {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'dsh-gufa-code', version: '1.0.0' },
      })
      // 把用户配置的 MCP 服务器传给 opencode（ACP session/new 的 mcpServers 参数）
      const mcpServers = typeof mcpServersArg === 'function' ? mcpServersArg() : []
      const created = await request('session/new', { cwd, mcpServers })
      const sessionId = created !== null && typeof created === 'object' ? created.sessionId : undefined
      if (typeof sessionId !== 'string') throw new Error('opencode session/new 未返回 sessionId')
      const result = await request('session/prompt', {
        sessionId,
        prompt: [{ type: 'text', text: prompt }],
      })
      const stopReason = result !== null && typeof result === 'object' ? result.stopReason : 'end_turn'

      // ACP 的 PromptResponse 带精确 token 用量（见 opencode translate.ts）：
      //   { inputTokens, outputTokens, totalTokens, thoughtTokens?,
      //     cachedReadTokens?, cachedWriteTokens? }
      // 这是真实统计，不是估算，直接透传给前端做用量环。
      const usage = result !== null && typeof result === 'object' && result.usage !== null
        && typeof result.usage === 'object' ? result.usage : null
      if (usage !== null) {
        send({ type: 'usage', usage })
      }

      send(stopReasonToFrame(stopReason))
      return { stopReason, usage }
    } catch (error) {
      const message = error !== null && typeof error === 'object' && typeof error.message === 'string'
        ? error.message
        : String(error)
      const detail = stderrBuf.trim() === '' ? '' : `（stderr: ${stderrBuf.trim().slice(0, 300)}）`
      send({ type: 'error', message: `opencode 请求失败：${message}${detail}`, code: 'OPENCODE_ERROR' })
      return { stopReason: 'error' }
    } finally {
      abort()
    }
  })()
}

/** 探测可用的 opencode CLI；返回 { bin, prefixArgs } 或 null。 */
export function findOpencodeBin(env = process.env) {
  if (typeof env.OPENCODE_BIN === 'string' && env.OPENCODE_BIN !== '') {
    return { bin: env.OPENCODE_BIN, prefixArgs: [] }
  }

  // 随包分发的 opencode.exe（优先，开箱即用）
  try {
    const exeDir = dirname(process.execPath)
    const bundled = join(exeDir, 'opencode.exe')
    if (existsSync(bundled)) return { bin: toNativePath(bundled), prefixArgs: [] }
  } catch {
    /* 忽略 */
  }

  // 配置文件 .codebuddy-opencode.json：{ bin, prefixArgs? }
  // 每次请求都读，改完不用重启。编译成单文件后 import.meta.url 指向包内部，
  // 所以额外从可执行文件所在目录和用户目录找。
  const candidates = []
  try {
    const here = dirname(fileURLToPath(import.meta.url))
    candidates.push(join(here, '..', '.codebuddy-opencode.json'))
    candidates.push(join(here, '.codebuddy-opencode.json'))
  } catch {
    /* 编译环境下可能取不到 */
  }
  try {
    const exeDir = dirname(process.execPath)
    candidates.push(join(exeDir, '.codebuddy-opencode.json'))
    candidates.push(join(exeDir, '..', '.codebuddy-opencode.json'))
  } catch {
    /* 忽略 */
  }
  try {
    const home = env.USERPROFILE ?? env.HOME
    if (typeof home === 'string' && home !== '') {
      candidates.push(join(home, '.codebuddy-opencode.json'))
    }
  } catch {
    /* 忽略 */
  }

  for (const configFile of candidates) {
    try {
      if (!existsSync(configFile)) continue
      const config = JSON.parse(readFileSync(configFile, 'utf-8'))
      if (config !== null && typeof config === 'object' && typeof config.bin === 'string' && config.bin !== '') {
        return { bin: config.bin, prefixArgs: Array.isArray(config.prefixArgs) ? config.prefixArgs : [] }
      }
    } catch {
      /* 该路径不可用：继续下一个 */
    }
  }
  return null
}
