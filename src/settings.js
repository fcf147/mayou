/**
 * 设置存储：统一管理本程序的持久化偏好。
 *
 * 位置：<userData>/settings.json
 * 只存「用户显式改过」的键，键不存在表示用默认值（便于版本升级加新项）。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** 默认设置：新增项必须在这里给默认值。 */
export const DEFAULT_SETTINGS = {
  // ── 外观 ──
  appearance: {
    theme: 'dark',            // dark | light
    accent: '#c0392b',        // 主色
    density: 'comfortable',   // comfortable | compact
    fontSize: 13,             // 界面字号基准
  },
  // ── 编辑器 ──
  editor: {
    fontSize: 13,
    lineHeight: 1.55,
    tabSize: 2,
    wordWrap: 'off',          // off | on
    minimap: true,
    lineNumbers: true,
    autoSave: 'off',          // off | afterDelay | onFocusChange
    autoSaveDelay: 1000,
    bracketPairColorization: true,
    renderWhitespace: 'none', // none | selection | all
  },
  // ── AI ──
  ai: {
    temperature: 0.7,
    maxContextMessages: 30,
    alwaysIncludeActiveFile: false,
  },
  // ── 终端 ──
  terminal: {
    fontSize: 12.5,
    cursorBlink: true,
    scrollback: 5000,
    shell: '',                // 空 = 用默认（Windows PowerShell）
  },
  // ── 文件 ──
  files: {
    autoSaveOnBlur: false,
    trimTrailingWhitespace: false,
    insertFinalNewline: false,
    encoding: 'auto',         // auto | utf8 | utf16le
  },
  // ── 通知 ──
  notifications: {
    agentDone: true,        // 回答完成
    errors: true,           // 出错提醒
    permission: true,       // 需要授权
    sound: false,           // 提示音
  },
  // ── 快捷键 ──
  shortcuts: {
    sendMessage: 'Enter',
    newChat: 'Ctrl+N',
    commandPalette: 'F1',
    goToFile: 'Ctrl+P',
    formatDocument: 'Shift+Alt+F',
  },
  // ── 高级 ──
  advanced: {
    showMenuBar: false,       // 是否显示原生菜单栏（文件/编辑/视图…）
    confirmDelete: true,
    restoreLastWorkspace: true,
    logLevel: 'info',       // info | debug | trace
  },
}

/** 深合并：只覆盖用户改过的键，未涉及的保持默认。 */
function deepMerge(base, patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return patch ?? base
  const out = { ...base }
  for (const [k, v] of Object.entries(patch)) {
    if (v !== null && typeof v === 'object' && !Array.isArray(v)
        && base !== null && typeof base === 'object' && base[k] !== null && typeof base[k] === 'object') {
      out[k] = deepMerge(base[k], v)
    } else {
      out[k] = v
    }
  }
  return out
}

export class SettingsStore {
  constructor(dataDir) {
    this.dir = dataDir
    this.file = join(dataDir, 'settings.json')
    this.user = {}
    this.load()
  }

  load() {
    try {
      if (!existsSync(this.dir)) mkdirSync(this.dir, { recursive: true })
      if (existsSync(this.file)) {
        const raw = JSON.parse(readFileSync(this.file, 'utf-8'))
        this.user = raw !== null && typeof raw === 'object' ? raw : {}
      }
    } catch {
      this.user = {}
    }
  }

  save() {
    try {
      if (!existsSync(this.dir)) mkdirSync(this.dir, { recursive: true })
      writeFileSync(this.file, JSON.stringify(this.user, null, 2), 'utf-8')
      return true
    } catch {
      return false
    }
  }

  /** 合并后的完整设置（默认值 + 用户覆盖）。 */
  all() {
    return deepMerge(DEFAULT_SETTINGS, this.user)
  }

  /** 只取某一组，例如 get('editor')。 */
  get(section) {
    const merged = this.all()
    return merged[section] ?? null
  }

  /**
   * 更新某组设置。
   * @param {string} section 分组名
   * @param {object} patch   该组内要改的键
   */
  update(section, patch) {
    if (typeof section !== 'string' || section === '') throw new Error('缺少 section')
    if (patch === null || typeof patch !== 'object') throw new Error('参数无效')
    const allowed = DEFAULT_SETTINGS[section]
    if (allowed === undefined) throw new Error('未知的设置分组：' + section)
    const next = { ...(this.user[section] ?? {}) }
    for (const [k, v] of Object.entries(patch)) {
      // 只接受默认值里存在的键，避免垃圾数据堆积
      if (!(k in allowed)) continue
      // 类型校验：与默认值同类型才收
      if (typeof allowed[k] !== typeof v && !(allowed[k] === null)) continue
      next[k] = v
    }
    this.user[section] = next
    const ok = this.save()
    return { ok, section, values: deepMerge(allowed, next) }
  }

  /** 重置某组或全部。 */
  reset(section) {
    if (typeof section === 'string' && section !== '') {
      delete this.user[section]
      this.save()
      return { ok: true, section }
    }
    this.user = {}
    this.save()
    return { ok: true, all: true }
  }

  /** 导出/导入（便于迁移）。 */
  exportAll() {
    return { version: 1, settings: this.all() }
  }

  importAll(payload) {
    if (payload === null || typeof payload !== 'object') throw new Error('无效的设置数据')
    const src = payload.settings !== null && typeof payload.settings === 'object' ? payload.settings : payload
    this.user = {}
    for (const section of Object.keys(DEFAULT_SETTINGS)) {
      if (src[section] !== null && typeof src[section] === 'object') {
        this.user[section] = src[section]
      }
    }
    this.save()
    return { ok: true }
  }
}
