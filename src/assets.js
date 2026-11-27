/**
 * 内嵌前端资源。
 *
 * 用 Bun 的 text loader 把 html/js 作为字符串导入，编译时直接内联进 exe，
 * 运行时不需要任何外部 web/ 目录 —— 真正的单一文件。
 */
export const ASSETS = {
  'index.html': await import('../web/index.html', { with: { type: 'text' } }).then((m) => m.default),
  'client.js': await import('../web/client.js', { with: { type: 'text' } }).then((m) => m.default),
  'vendor/react-bundle.js': await import('../web/vendor/react-bundle.js', { with: { type: 'text' } }).then((m) => m.default),
}

/**
 * opencode 模型配置：构建时从本机读取并内嵌，运行时写到隔离 HOME。
 * 这样编译后的 exe 不依赖用户目录里的配置文件。
 */
export const EMBEDDED_OPENCODE_CONFIG = await (async () => {
  try {
    const { readFileSync } = await import('node:fs')
    const { homedir } = await import('node:os')
    const { join } = await import('node:path')
    // 优先用仓库自带的脱敏配置（不含明文密钥），回落到用户本机配置
    const local = new URL('../web/opencode.json', import.meta.url)
    try { return readFileSync(local, 'utf-8') } catch { /* 回落到用户配置 */ }
    const p = join(homedir(), '.config', 'opencode', 'opencode.json')
    return readFileSync(p, 'utf-8')
  } catch {
    return null
  }
})()
