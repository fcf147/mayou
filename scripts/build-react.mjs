/**
 * 把 React / ReactDOM 打包成浏览器可直接 <script> 引入的 IIFE，
 * 暴露 window.React / window.ReactDOM。
 *
 * React 19 不再提供 UMD，所以自己生成。
 */
import { build } from 'bun'

const out = await build({
  entrypoints: ['./src/react-entry.js'],
  target: 'browser',
  format: 'iife',
  minify: false,
  outdir: './web/vendor',
  naming: 'react-bundle.js',
})

if (out.success === false) {
  console.error('打包失败')
  for (const log of out.logs) console.error(log)
  process.exit(1)
}
console.log('已生成 web/vendor/react-bundle.js')
