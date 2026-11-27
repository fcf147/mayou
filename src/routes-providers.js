/**
 * 服务商（Provider）相关的 RPC 路由。
 *
 * 对齐 opencode 原生模型管理方式：
 *   providers.list      列出预置 + 自定义服务商（apiKey 打码）
 *   providers.save      保存某个服务商的 Key / baseURL / 自定义项
 *   providers.remove    删除自定义服务商，或清空预置项的 Key
 *   providers.refresh   用该服务商的 baseURL+apiKey 拉 /models，回填模型清单
 *   providers.setCurrent 切换当前服务商/模型
 *   providers.models    列出当前服务商的可用模型
 */

function httpError(status, message, code) {
  const e = new Error(message)
  e.status = status
  e.code = code ?? 'ERROR'
  return e
}

export function registerProviderRoutes(api, state) {
  const { method } = api
  const store = () => state.providerStore

  method('providers.list', async () => {
    const s = store()
    if (s === null) return { providers: [], current: null, currentModel: null }
    return {
      providers: s.list(),
      current: s.currentProvider(),
      currentModel: s.currentModel(),
    }
  })

  method('providers.save', async (body) => {
    const s = store()
    if (s === null) throw httpError(500, '服务商存储未初始化', 'NO_STORE')
    const id = typeof body?.id === 'string' ? body.id : ''
    if (id === '') throw httpError(400, '缺少 id', 'BAD_INPUT')
    const patch = {}
    for (const f of ['name', 'baseURL', 'apiKey', 'package']) {
      if (typeof body?.[f] === 'string') patch[f] = body[f]
    }
    if (Array.isArray(body?.models)) patch.models = body.models
    if (typeof body?.enabled === 'boolean') patch.enabled = body.enabled
    if (body?.custom === true) patch.custom = true
    return s.upsert(id, patch)
  })

  method('providers.remove', async (body) => {
    const s = store()
    if (s === null) throw httpError(500, '服务商存储未初始化', 'NO_STORE')
    const id = typeof body?.id === 'string' ? body.id : ''
    if (id === '') throw httpError(400, '缺少 id', 'BAD_INPUT')
    return s.remove(id)
  })

  /**
   * 刷新模型列表：向该服务商的 /models 发请求。
   * 支持 OpenAI 兼容（GET /models + Bearer）与 Anthropic（GET /v1/models + x-api-key）。
   */
  method('providers.refresh', async (body) => {
    const s = store()
    if (s === null) throw httpError(500, '服务商存储未初始化', 'NO_STORE')
    const id = typeof body?.id === 'string' ? body.id : ''
    const cfg = s.resolve(id)
    if (cfg === null) throw httpError(404, '没有这个服务商：' + id, 'NO_PROVIDER')
    if (cfg.baseURL === '') throw httpError(400, '该服务商还没填 baseURL', 'NO_BASEURL')
    if (cfg.apiKey === '' && id !== 'ollama') throw httpError(400, '请先填写 API Key', 'NO_KEY')

    const base = cfg.baseURL.replace(/\/+$/, '')
    const isAnthropic = String(cfg.package).includes('anthropic')
    const url = base + '/models'
    const headers = { accept: 'application/json' }
    if (isAnthropic) {
      headers['x-api-key'] = cfg.apiKey
      headers['anthropic-version'] = '2023-06-01'
    } else if (cfg.apiKey !== '') {
      headers.authorization = `Bearer ${cfg.apiKey}`
    }

    let res
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 20000)
      res = await fetch(url, { method: 'GET', headers, signal: ctrl.signal })
      clearTimeout(timer)
    } catch (error) {
      throw httpError(502, `请求 ${url} 失败：${String(error?.message ?? error)}`, 'REFRESH_FAIL')
    }

    const text = await res.text()
    if (!res.ok) {
      throw httpError(502, `服务商返回 ${res.status}：${text.slice(0, 200)}`, 'REFRESH_HTTP')
    }

    let ids = []
    // 模型 → 上下文上限。不同服务商对同一模型给的上限可能不同，
    // 所以按「服务商 + 模型」存，不按模型名全局存。
    let limits = {}
    try {
      const json = JSON.parse(text)
      // OpenAI: { data: [{ id, limit: { context } }] } / Anthropic 类似 / 也有直接数组
      const arr = Array.isArray(json) ? json : (Array.isArray(json?.data) ? json.data : [])
      for (const item of arr) {
        if (typeof item === 'string') { ids.push(item); continue }
        const id = typeof item?.id === 'string' ? item.id : ''
        if (id === '') continue
        ids.push(id)
        // 各家字段名略有差异，按优先级取
        const ctx = Number(
          item?.limit?.context
          ?? item?.context_length
          ?? item?.max_context_length
          ?? item?.context_window
          ?? item?.top_provider?.context_length
          ?? 0,
        )
        if (Number.isFinite(ctx) && ctx > 0) limits[id] = ctx
      }
    } catch {
      throw httpError(502, '模型列表不是合法 JSON', 'REFRESH_PARSE')
    }

    if (ids.length === 0) throw httpError(502, '服务商没有返回任何模型', 'EMPTY_MODELS')
    ids.sort()
    s.upsert(id, { models: ids, modelLimits: limits })
    return {
      id,
      count: ids.length,
      models: ids,
      // 有多少个模型拿到了真实上限，便于界面提示覆盖率
      limitsKnown: Object.keys(limits).length,
    }
  })

  method('providers.setCurrent', async (body) => {
    const s = store()
    if (s === null) throw httpError(500, '服务商存储未初始化', 'NO_STORE')
    const providerId = typeof body?.providerId === 'string' ? body.providerId : ''
    const modelId = typeof body?.modelId === 'string' ? body.modelId : ''
    if (providerId === '') throw httpError(400, '缺少 providerId', 'BAD_INPUT')
    const cfg = s.resolve(providerId)
    if (cfg === null) throw httpError(404, '没有这个服务商：' + providerId, 'NO_PROVIDER')
    if (cfg.apiKey === '' && providerId !== 'ollama' && providerId !== 'opencode') {
      throw httpError(400, '该服务商还没配置 API Key', 'NO_KEY')
    }
    return s.setCurrent(providerId, modelId !== '' ? modelId : (cfg.models[0] ?? null))
  })

  /** 当前选中服务商的可选模型。 */
  method('providers.models', async (body) => {
    const s = store()
    if (s === null) return { providerId: null, models: [] }
    const id = typeof body?.providerId === 'string' && body.providerId !== ''
      ? body.providerId
      : s.currentProvider()
    const cfg = s.resolve(id)
    return { providerId: id, models: cfg?.models ?? [] }
  })
}
