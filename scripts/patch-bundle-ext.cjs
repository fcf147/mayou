#!/usr/bin/env node
/**
 * 给 helpers.cjs 打扩展 + 远程工作区补丁（无 bun 环境）。
 * 关键点：remote.js 里的 `import('ssh2')` 在 bundle 环境里不可用，
 * 而 bundle 已有 loadSsh2（SSH 功能用的），补丁里复用它。
 */
const fs = require('fs')
const p = 'app/helpers.cjs'
let s = fs.readFileSync(p, 'utf8')
let n = 0
const edit = (from, to, label) => {
  if (!s.includes(from)) {
    if (s.includes(to)) { console.log('SKIP ' + label); return }
    console.log('MISS ' + label); return
  }
  s = s.split(from).join(to); n++; console.log('OK ' + label)
}

edit(
  `    extensionStore: options.extensionStore ?? null,`,
  `    extensionStore: options.extensionStore ?? null,
    remoteWorkspace: options.remoteWorkspace ?? null,`,
  'state 字段')

edit(
  `  registerMcpRoutes(api, state);`,
  `  registerMcpRoutes(api, state);
  registerExtensionRoutes(api, state);
  registerRemoteRoutes(api, state);`,
  '注册路由')

if (!s.includes('module.exports.ExtensionStore')) {
  const extCode = fs.readFileSync('src/extensions.js', 'utf8')
    .replace(/^import .*$/gm, '')
    .replace('export class ExtensionStore', 'class ExtensionStore')
    .replace(/\bexistsSync\(/g, '__ext_existsSync(')
    .replace(/\bmkdirSync\(/g, '__ext_mkdirSync(')
    .replace(/\breadFileSync\(/g, '__ext_readFileSync(')
    .replace(/\bwriteFileSync\(/g, '__ext_writeFileSync(')
    .replace(/\breaddirSync\(/g, '__ext_readdirSync(')
    .replace(/\bcpSync\(/g, '__ext_cpSync(')
    .replace(/\brmSync\(/g, '__ext_rmSync(')
    .replace(/\bdirname\(/g, '__ext_dirname(')
    .replace(/\bjoin\(/g, '__ext_join(')
    .replace(/\bbasename\(/g, '__ext_basename(')
    .replace(/\bresolve\(/g, '__ext_resolve(')
    .replace(/\bvm\./g, '__ext_vm.')

  const extRoutes = fs.readFileSync('src/routes-extensions.js', 'utf8')
    .replace(/export function registerExtensionRoutes/, 'function registerExtensionRoutes')

  let remoteCode = fs.readFileSync('src/remote.js', 'utf8')
    .replace(/^import .*$/gm, '')
    .replace('export class RemoteWorkspace', 'class RemoteWorkspace')
    // 复用 bundle 里已有的 loadSsh2（SSH 功能用），去掉本文件的懒加载定义
    .replace(/let loadSsh2Promise[\s\S]*?return loadSsh2Promise\s*\n\}/, '')
    .replace(/\bcreateWriteStream\(/g, '__remote_createWriteStream(')
    .replace(/\bexistsSync\(/g, '__ext_existsSync(')
    .replace(/\bmkdirSync\(/g, '__ext_mkdirSync(')
    .replace(/\bwriteFileSync\(/g, '__ext_writeFileSync(')
    .replace(/\bdirname\(/g, '__ext_dirname(')
    .replace(/\bjoin\(/g, '__ext_join(')
    .replace(/\bposix\./g, '__remote_posix.')

  const remoteRoutes = fs.readFileSync('src/routes-remote.js', 'utf8')
    .replace(/export function registerRemoteRoutes/, 'function registerRemoteRoutes')

  s += `
/* ── 扩展 + 远程工作区增量补丁 ─────────────────────────────── */
var __ext_fs = require('node:fs');
var __ext_path = require('node:path');
var __ext_vm = require('node:vm');
var __ext_existsSync = __ext_fs.existsSync;
var __ext_mkdirSync = __ext_fs.mkdirSync;
var __ext_readFileSync = __ext_fs.readFileSync;
var __ext_writeFileSync = __ext_fs.writeFileSync;
var __ext_readdirSync = __ext_fs.readdirSync;
var __ext_cpSync = __ext_fs.cpSync;
var __ext_rmSync = __ext_fs.rmSync;
var __ext_dirname = __ext_path.dirname;
var __ext_join = __ext_path.join;
var __ext_basename = __ext_path.basename;
var __ext_resolve = __ext_path.resolve;
var __remote_posix = __ext_path.posix;
var __remote_createWriteStream = __ext_fs.createWriteStream;
${extCode}
${extRoutes}
${remoteCode}
${remoteRoutes}
module.exports.ExtensionStore = ExtensionStore;
module.exports.RemoteWorkspace = RemoteWorkspace;
`
  n++; console.log('OK 新模块追加')
}

fs.writeFileSync(p, s, 'utf8')
console.log(`\n本次改动 ${n} 处`)
