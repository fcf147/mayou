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
