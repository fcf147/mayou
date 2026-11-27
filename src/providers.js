/**
 * 服务商（Provider）目录与管理。
 *
 * 设计依据 opencode 原生的 provider 机制：
 *   - provider 由「package + settings(baseURL/apiKey) + models」描述
 *   - 内置一个官方免费通道：id=opencode, apiKey=public,
 *     baseURL=https://opencode.ai/inference/openai/v1（free 模型限流、无需注册）
 *   - 其它服务商默认预置但未配置，用户填入自己的 API Key 后才可用
 *   - 支持完全自定义（任意 baseURL + apiKey + 模型名）
 *
 * 用户配置存放在 <dataDir>/providers.json，与内嵌默认值合并后生效。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** 预置服务商：开箱可见，填 Key 即用。baseURL 取自各家官方 OpenAI 兼容端点。 */
export const PRESET_PROVIDERS = [
  {
    id: 'opencode',
    name: 'OpenCode 免费通道',
    hint: '无需注册，免费模型有频率限制',
    package: '@opencode/ai/providers/openai-compatible',
    baseURL: 'https://opencode.ai/inference/openai/v1',
    apiKey: 'public',
    builtin: true,
    requiresKey: false,
  },
  {
    id: 'openai',
    name: 'OpenAI',
    hint: 'platform.openai.com/api-keys',
    package: '@opencode/ai/providers/openai-compatible',
    baseURL: 'https://api.openai.com/v1',
    apiKey: '',
    requiresKey: true,
  },
  {
    id: 'anthropic',
    name: 'Anthropic (Claude)',
    hint: 'console.anthropic.com',
    package: '@opencode/ai/providers/anthropic',
    baseURL: 'https://api.anthropic.com',
    apiKey: '',
    requiresKey: true,
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    hint: 'platform.deepseek.com/api_keys',
    package: '@opencode/ai/providers/openai-compatible',
    baseURL: 'https://api.deepseek.com/v1',
    apiKey: '',
    requiresKey: true,
  },
  {
    id: 'google',
    name: 'Google Gemini',
    hint: 'aistudio.google.com/apikey',
    package: '@opencode/ai/providers/google',
    baseURL: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: '',
    requiresKey: true,
  },
  {
    id: 'moonshot',
    name: 'Moonshot (Kimi)',
    hint: 'platform.moonshot.cn/console/api-keys',
    package: '@opencode/ai/providers/openai-compatible',
    baseURL: 'https://api.moonshot.cn/v1',
    apiKey: '',
    requiresKey: true,
  },
  {
    id: 'zhipu',
    name: '智谱 GLM',
    hint: 'open.bigmodel.cn/usercenter/apikeys',
    package: '@opencode/ai/providers/openai-compatible',
    baseURL: 'https://open.bigmodel.cn/api/paas/v4',
    apiKey: '',
    requiresKey: true,
  },
  {
    id: 'dashscope',
    name: '阿里通义千问',
    hint: 'bailian.console.aliyun.com',
    package: '@opencode/ai/providers/openai-compatible',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    apiKey: '',
    requiresKey: true,
  },
  {
    id: 'volcengine',
    name: '火山引擎（豆包）',
    hint: 'console.volcengine.com/ark',
    package: '@opencode/ai/providers/openai-compatible',
    baseURL: 'https://ark.cn-beijing.volces.com/api/v3',
    apiKey: '',
    requiresKey: true,
  },
  {
    id: 'siliconflow',
    name: '硅基流动',
    hint: 'cloud.siliconflow.cn/account/ak',
    package: '@opencode/ai/providers/openai-compatible',
    baseURL: 'https://api.siliconflow.cn/v1',
    apiKey: '',
    requiresKey: true,
  },
  {
    id: 'groq',
    name: 'Groq',
    hint: 'console.groq.com/keys',
    package: '@opencode/ai/providers/openai-compatible',
    baseURL: 'https://api.groq.com/openai/v1',
    apiKey: '',
    requiresKey: true,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    hint: 'openrouter.ai/keys',
    package: '@opencode/ai/providers/openai-compatible',
    baseURL: 'https://openrouter.ai/api/v1',
    apiKey: '',
    requiresKey: true,
  },
  {
    id: 'mistral',
    name: 'Mistral',
    hint: 'console.mistral.ai/api-keys',
    package: '@opencode/ai/providers/openai-compatible',
    baseURL: 'https://api.mistral.ai/v1',
    apiKey: '',
    requiresKey: true,
  },
  {
    id: 'xai',
    name: 'xAI (Grok)',
    hint: 'console.x.ai',
    package: '@opencode/ai/providers/openai-compatible',
    baseURL: 'https://api.x.ai/v1',
    apiKey: '',
    requiresKey: true,
  },
  {
    id: 'ollama',
    name: 'Ollama（本地）',
    hint: '本机 11434 端口的本地模型',
    package: '@opencode/ai/providers/openai-compatible',
    baseURL: 'http://127.0.0.1:11434/v1',
    apiKey: 'ollama',
    requiresKey: false,
  },
]

/** OpenCode 免费通道内置的可用模型（public key 可访问的 free 系列）。 */
export const OPENCODE_FREE_MODELS = [
  'big-pickle',
  'deepseek-v4.1-flash-free',
  'mimo-v2.6-flash-free',
  'glm-5.3-flash',
  'qwen3.8-flash',
  'gemini-3.5-flash-lite',
  'gpt-5-nano',
  'kimi-k2.7-code',
  'minimax-m2.5',
  'iceman-free',
  'beam-free',
  'flint-40b-free',
  'nemotron-3.5-lightning-free',
  'seaglass-alpha-free',
  'hy4-flash-free',
]

/**
 * 服务商存储：预置 + 用户改动。
 * 落盘只有「用户改过的部分」，预置项始终以代码为准（便于版本升级）。
 */
export class ProviderStore {
  constructor(dataDir) {
    this.dir = dataDir
    this.file = join(dataDir, 'providers.json')
    this.user = { providers: {}, current: null }
    this.load()
  }

  load() {
    try {
      if (!existsSync(this.dir)) mkdirSync(this.dir, { recursive: true })
      if (existsSync(this.file)) {
        const raw = JSON.parse(readFileSync(this.file, 'utf-8'))
        this.user = {
          providers: raw?.providers !== null && typeof raw?.providers === 'object' ? raw.providers : {},
          current: typeof raw?.current === 'string' ? raw.current : null,
        }
      }
    } catch {
      this.user = { providers: {}, current: null }
    }
  }

  save() {
    try {
      if (!existsSync(this.dir)) mkdirSync(this.dir, { recursive: true })
      writeFileSync(this.file, JSON.stringify(this.user, null, 2), 'utf-8')
    } catch { /* 写失败不阻塞使用 */ }
  }

  /** 合并预置 + 用户配置，返回完整列表（给界面用，apiKey 打码）。 */
  list() {
    const out = []
    for (const preset of PRESET_PROVIDERS) {
      const u = this.user.providers[preset.id] ?? {}
      const apiKey = typeof u.apiKey === 'string' ? u.apiKey : preset.apiKey
      const baseURL = typeof u.baseURL === 'string' && u.baseURL !== '' ? u.baseURL : preset.baseURL
      out.push({
        id: preset.id,
        name: preset.name,
        hint: preset.hint ?? '',
        baseURL,
        builtin: preset.builtin === true,
        requiresKey: preset.requiresKey === true,
        hasKey: typeof apiKey === 'string' && apiKey !== '',
        // 打码显示
        keyMasked: maskKey(apiKey),
        models: Array.isArray(u.models) ? u.models : (preset.id === 'opencode' ? OPENCODE_FREE_MODELS : []),
        enabled: u.enabled !== false,
      })
    }
    // 用户自定义服务商
    for (const [id, u] of Object.entries(this.user.providers)) {
      if (PRESET_PROVIDERS.some((p) => p.id === id)) continue
      if (u === null || typeof u !== 'object' || u.custom !== true) continue
      out.push({
        id,
        name: typeof u.name === 'string' ? u.name : id,
        hint: '自定义',
        baseURL: typeof u.baseURL === 'string' ? u.baseURL : '',
        builtin: false,
        requiresKey: true,
        hasKey: typeof u.apiKey === 'string' && u.apiKey !== '',
        keyMasked: maskKey(u.apiKey),
        models: Array.isArray(u.models) ? u.models : [],
        enabled: u.enabled !== false,
        custom: true,
        package: typeof u.package === 'string' ? u.package : '@opencode/ai/providers/openai-compatible',
      })
    }
    return out
  }

  /** 取某个服务商的完整配置（含真实 apiKey，供后端连接用）。 */
  resolve(id) {
    const preset = PRESET_PROVIDERS.find((p) => p.id === id)
    const u = this.user.providers[id] ?? {}
    if (preset === undefined && u.custom !== true) return null
    return {
      id,
      name: typeof u.name === 'string' && u.name !== '' ? u.name : (preset?.name ?? id),
      baseURL: typeof u.baseURL === 'string' && u.baseURL !== '' ? u.baseURL : (preset?.baseURL ?? ''),
      apiKey: typeof u.apiKey === 'string' ? u.apiKey : (preset?.apiKey ?? ''),
      package: typeof u.package === 'string' && u.package !== '' ? u.package : (preset?.package ?? '@opencode/ai/providers/openai-compatible'),
      models: Array.isArray(u.models) ? u.models : (id === 'opencode' ? OPENCODE_FREE_MODELS : []),
      // 每个模型的真实上下文上限（各服务商独立）
      modelLimits: u.modelLimits !== null && typeof u.modelLimits === 'object' ? u.modelLimits : {},
      enabled: u.enabled !== false,
    }
  }

  /** 保存/更新服务商配置。 */
  upsert(id, patch) {
    const key = String(id ?? '').trim()
    if (key === '') throw new Error('缺少服务商 id')
    const existing = this.user.providers[key] ?? (PRESET_PROVIDERS.find((p) => p.id === key) !== undefined ? {} : { custom: true })
    const next = { ...existing }
    if (patch === null || typeof patch !== 'object') throw new Error('参数无效')
    for (const field of ['name', 'baseURL', 'apiKey', 'package']) {
      if (typeof patch[field] === 'string') next[field] = patch[field]
    }
    if (Array.isArray(patch.models)) next.models = patch.models.filter((m) => typeof m === 'string' && m !== '')
    // 模型 → 上下文上限（来自服务商 /models 响应，按服务商分别保存）
    if (patch.modelLimits !== null && typeof patch.modelLimits === 'object') {
      next.modelLimits = { ...(next.modelLimits ?? {}), ...patch.modelLimits }
    }
    if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled
    if (patch.custom === true) next.custom = true
    this.user.providers[key] = next
    this.save()
    return { id: key }
  }

  remove(id) {
    const key = String(id ?? '')
    if (PRESET_PROVIDERS.some((p) => p.id === key)) {
      // 预置项不能删，只能清空 Key
      const next = { ...(this.user.providers[key] ?? {}) }
      next.apiKey = ''
      this.user.providers[key] = next
      this.save()
      return { cleared: true }
    }
    delete this.user.providers[key]
    this.save()
    return { removed: true }
  }

  currentProvider() {
    return this.user.current ?? 'opencode'
  }

  currentModel() {
    return this.user.currentModel ?? null
  }

  setCurrent(providerId, modelId) {
    if (typeof providerId === 'string' && providerId !== '') this.user.current = providerId
    if (typeof modelId === 'string' && modelId !== '') this.user.currentModel = modelId
    this.save()
    return { provider: this.user.current, model: this.user.currentModel ?? null }
  }
}

function maskKey(key) {
  if (typeof key !== 'string' || key === '') return ''
  if (key.length <= 8) return '••••'
  return `${key.slice(0, 4)}${'•'.repeat(Math.min(12, key.length - 8))}${key.slice(-4)}`
}
