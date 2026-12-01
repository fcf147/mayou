#!/usr/bin/env node
/**
 * 给 helpers.cjs 打 MCP 支持补丁（用于没有 bun 的环境）。
 *
 * 背景：正常构建用 bun 把 src/helpers-entry.js 打成 app/helpers.cjs。
 * 但本机 bun 已删除，本脚本做等价的增量修改，幂等可重复运行。
 * 若以后恢复 bun，直接跑 build-desktop.sh 即可，本脚本会被覆盖，无需再用。
 *
 * 用法：node scripts/patch-bundle-mcp.cjs
 */
const fs = require('fs')
const p = 'app/helpers.cjs'
let s = fs.readFileSync(p, 'utf8')
let n = 0
const edit = (from, to, label) => {
  if (!s.includes(from)) {
    if (s.includes(to)) { console.log('SKIP(已打过) ' + label); return }
    console.log('MISS ' + label)
    return
  }
  s = s.split(from).join(to); n++; console.log('OK ' + label)
}

/* PHP 风格：精确替换 bun 产出的 CJS 片段 */
edit(
  `return JSON.stringify(config, null, 2);`,
  `try {
    var mcp = state.mcpStore?.toOpenCodeConfig?.();
    if (mcp !== null && mcp !== undefined) config.mcp = mcp;
  } catch {}
  return JSON.stringify(config, null, 2);`,
  'config 注入 mcp')

edit(
  `const { bin, prefixArgs = [], cwd, prompt, onFrame, onPermission, signal, embeddedConfig } = options;`,
  `const { bin, prefixArgs = [], cwd, prompt, onFrame, onPermission, signal, embeddedConfig } = options;
  const mcpServersArg = options.mcpServers;`,
  'mcpServersArg')

edit(
  `const created = await request("session/new", { cwd, mcpServers: [] });`,
  `const mcpServers = typeof mcpServersArg === "function" ? mcpServersArg() : (Array.isArray(mcpServersArg) ? mcpServersArg : []);
      const created = await request("session/new", { cwd, mcpServers });`,
  'session/new mcpServers')

edit(
  `embeddedConfig: buildConfigFromProvider(state, body?.temperature),`,
  `embeddedConfig: buildConfigFromProvider(state, body?.temperature),
        mcpServers: typeof state.mcpStore?.toACPServers === "function" ? state.mcpStore.toACPServers() : [],`,
  '传 mcpServers')

edit(
  `    settingsStore: options.settingsStore ?? null`,
  `    settingsStore: options.settingsStore ?? null,
    mcpStore: options.mcpStore ?? null,`,
  'state.mcpStore')

edit(
  `registerSettingsRoutes(api, state);`,
  `registerSettingsRoutes(api, state);
  registerMcpRoutes(api, state);`,
  '注册 mcp 路由')

if (!s.includes('module.exports.MCPStore')) {
  const mcpCode = fs.readFileSync('src/mcp-store.js', 'utf8')
    .replace(/^import .*$/gm, '')
    .replace('export class MCPStore', 'class MCPStore')
    .replace(/\bexistsSync\(/g, '__mcp_existsSync(')
    .replace(/\bmkdirSync\(/g, '__mcp_mkdirSync(')
    .replace(/\breadFileSync\(/g, '__mcp_readFileSync(')
    .replace(/\bwriteFileSync\(/g, '__mcp_writeFileSync(')
    .replace(/\bjoin\(/g, '__mcp_join(')
    .replace(/\bdirname\(/g, '__mcp_dirname(')

  const routesCode = fs.readFileSync('src/routes-mcp.js', 'utf8')
    .replace(/export function registerMcpRoutes/, 'function registerMcpRoutes')

  s += `
/* ── MCP 增量补丁 ─────────────────────────────────────────── */
var __mcp_fs = require('node:fs');
var __mcp_path = require('node:path');
var __mcp_existsSync = __mcp_fs.existsSync;
var __mcp_mkdirSync = __mcp_fs.mkdirSync;
var __mcp_readFileSync = __mcp_fs.readFileSync;
var __mcp_writeFileSync = __mcp_fs.writeFileSync;
var __mcp_join = __mcp_path.join;
var __mcp_dirname = __mcp_path.dirname;
${mcpCode}
${routesCode}
module.exports.MCPStore = MCPStore;
`
  n++; console.log('OK MCPStore + routes 追加')
}

fs.writeFileSync(p, s, 'utf8')
console.log(`\n本次改动 ${n} 处`)
