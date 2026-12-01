/** 远程工作区路由。 */
export function registerRemoteRoutes(api, state) {
  const remote = state.remoteWorkspace
  if (remote === null || remote === undefined) {
    const unavailable = async () => { throw Object.assign(new Error('远程工作区未初始化'), { code: 'UNAVAILABLE' }) }
    for (const m of ['remote.status', 'remote.connect', 'remote.disconnect', 'remote.list', 'remote.read', 'remote.write', 'remote.stat']) {
      api.method(m, unavailable)
    }
    return
  }

  api.method('remote.status', async () => remote.status())
  api.method('remote.connect', async (body) => remote.connect(body ?? {}))
  api.method('remote.disconnect', async (body) => remote.disconnect(String(body?.id ?? '')))
  api.method('remote.list', async (body) => remote.list(String(body?.id ?? ''), body?.path ?? ''))
  api.method('remote.read', async (body) => remote.read(String(body?.id ?? ''), body?.path ?? ''))
  api.method('remote.write', async (body) => remote.write(String(body?.id ?? ''), body?.path ?? '', body?.content ?? ''))
  api.method('remote.stat', async (body) => remote.stat(String(body?.id ?? ''), body?.path ?? ''))
}
