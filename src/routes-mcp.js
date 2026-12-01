/**
 * MCP 服务器管理路由。
 */
export function registerMcpRoutes(api, state) {
  const store = state.mcpStore
  if (store === null || store === undefined) {
    const unavailable = async () => { throw Object.assign(new Error('MCP 存储未初始化'), { code: 'UNAVAILABLE' }) }
    api.method('mcp.list', unavailable)
    api.method('mcp.save', unavailable)
    api.method('mcp.remove', unavailable)
    return
  }

  api.method('mcp.list', async () => ({ servers: store.list() }))
  api.method('mcp.save', async (body) => ({ server: store.upsert(body ?? {}) }))
  api.method('mcp.remove', async (body) => store.remove(String(body?.id ?? '')))
}
