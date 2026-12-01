/** 扩展管理路由。 */
export function registerExtensionRoutes(api, state) {
  const store = state.extensionStore
  if (store === null || store === undefined) {
    const unavailable = async () => { throw Object.assign(new Error('扩展存储未初始化'), { code: 'UNAVAILABLE' }) }
    for (const m of ['ext.list', 'ext.install', 'ext.installUrl', 'ext.enable', 'ext.remove', 'ext.contributions']) {
      api.method(m, unavailable)
    }
    return
  }

  api.method('ext.list', async () => ({ entries: store.list() }))
  api.method('ext.install', async (body) => ({ entry: store.installFromDir(body?.path ?? '') }))
  api.method('ext.installUrl', async (body) => ({ entry: await store.installFromUrl(body?.url ?? '') }))
  api.method('ext.enable', async (body) => ({ entry: store.enable(body?.id ?? '', body?.enabled === true) }))
  api.method('ext.remove', async (body) => store.remove(body?.id ?? ''))

  /** 汇总所有启用插件的静态贡献（主题 / 面板 / commands 名字）。 */
  api.method('ext.contributions', async () => {
    const commands = []
    const themes = []
    const panels = []
    const errors = []
    const results = store.activateAll()
    for (const r of results) {
      if (r.ok !== true) {
        errors.push({ id: r.id, reason: r.reason, message: r.message ?? '' })
        continue
      }
      const reg = r.registered ?? {}
      for (const c of reg.commands ?? []) commands.push({ id: r.id, name: c.name })
      for (const t of reg.themes ?? []) themes.push({ id: r.id, ...t })
      for (const p of reg.panels ?? []) panels.push({ id: r.id, ...p })
    }
    return { commands, themes, panels, errors }
  })
}
