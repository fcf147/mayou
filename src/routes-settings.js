/**
 * 设置相关路由。
 *
 *   settings.all      读取全部（默认值 + 用户覆盖）
 *   settings.get      { section } 读取单组
 *   settings.update   { section, patch } 更新
 *   settings.reset    { section? } 重置
 *   settings.export   导出 JSON
 *   settings.import   { payload } 导入
 */

function httpError(status, message, code) {
  const e = new Error(message)
  e.status = status
  e.code = code ?? 'ERROR'
  return e
}

export function registerSettingsRoutes(api, state) {
  const { method } = api
  const store = () => state.settingsStore

  method('settings.all', async () => {
    const s = store()
    if (s === null || s === undefined) throw httpError(500, '设置存储未初始化', 'NO_STORE')
    return { settings: s.all() }
  })

  method('settings.get', async (body) => {
    const s = store()
    if (s === null || s === undefined) throw httpError(500, '设置存储未初始化', 'NO_STORE')
    const section = typeof body?.section === 'string' ? body.section : ''
    if (section === '') return { settings: s.all() }
    const value = s.get(section)
    if (value === null) throw httpError(404, '未知的设置分组：' + section, 'NO_SECTION')
    return { section, values: value }
  })

  method('settings.update', async (body) => {
    const s = store()
    if (s === null || s === undefined) throw httpError(500, '设置存储未初始化', 'NO_STORE')
    const section = typeof body?.section === 'string' ? body.section : ''
    const patch = body?.patch !== null && typeof body?.patch === 'object' ? body.patch : null
    if (section === '') throw httpError(400, '缺少 section', 'BAD_INPUT')
    if (patch === null) throw httpError(400, '缺少 patch', 'BAD_INPUT')
    try {
      return s.update(section, patch)
    } catch (error) {
      throw httpError(400, String(error?.message ?? error), 'BAD_INPUT')
    }
  })

  method('settings.reset', async (body) => {
    const s = store()
    if (s === null || s === undefined) throw httpError(500, '设置存储未初始化', 'NO_STORE')
    const section = typeof body?.section === 'string' ? body.section : ''
    return s.reset(section)
  })

  method('settings.export', async () => {
    const s = store()
    if (s === null || s === undefined) throw httpError(500, '设置存储未初始化', 'NO_STORE')
    return s.exportAll()
  })

  method('settings.import', async (body) => {
    const s = store()
    if (s === null || s === undefined) throw httpError(500, '设置存储未初始化', 'NO_STORE')
    try {
      return s.importAll(body?.payload ?? body)
    } catch (error) {
      throw httpError(400, String(error?.message ?? error), 'BAD_INPUT')
    }
  })
}
