var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __hasOwnProp = Object.prototype.hasOwnProperty;
function __accessProp(key) {
  return this[key];
}
var __toCommonJS = (from) => {
  var entry = (__moduleCache ??= new WeakMap).get(from), desc;
  if (entry)
    return entry;
  entry = __defProp({}, "__esModule", { value: true });
  if (from && typeof from === "object" || typeof from === "function") {
    for (var key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(entry, key))
        __defProp(entry, key, {
          get: __accessProp.bind(from, key),
          enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
        });
  }
  __moduleCache.set(from, entry);
  return entry;
};
var __moduleCache;
var __returnValue = (v) => v;
function __exportSetter(name, newValue) {
  this[name] = __returnValue.bind(null, newValue);
}
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, {
      get: all[name],
      enumerable: true,
      configurable: true,
      set: __exportSetter.bind(all, name)
    });
};

// src/helpers-entry.js
var exports_helpers_entry = {};
__export(exports_helpers_entry, {
  bridge: () => exports_opencode_bridge,
  server: () => exports_server
});
module.exports = __toCommonJS(exports_helpers_entry);

// src/opencode-bridge.js
var exports_opencode_bridge = {};
__export(exports_opencode_bridge, {
  findOpencodeBin: () => findOpencodeBin,
  runOpencodePrompt: () => runOpencodePrompt,
  stopReasonToFrame: () => stopReasonToFrame,
  updateToFrames: () => updateToFrames
});

// src/server.js
var exports_server = {};
__export(exports_server, {
  createApp: () => createApp,
  registerCoreRoutes: () => registerCoreRoutes,
  registerGitRoutes: () => registerGitRoutes,
  registerOpencodeRoutes: () => registerOpencodeRoutes,
  startServer: () => startServer
});

// src/opencode-bridge.js
var import_node_child_process = require("node:child_process");
var import_node_fs = require("node:fs");
var import_node_url = require("node:url");
var import_node_path = require("node:path");

// src/domain-event.js
var EventSource = Object.freeze({ live: "live", replay: "replay" });
function textOf(update) {
  const content = update.content;
  return {
    messageId: String(update.messageId ?? ""),
    text: content !== null && typeof content === "object" && typeof content.text === "string" ? content.text : ""
  };
}
function toolIdentity(update) {
  return { callId: String(update.toolCallId ?? ""), name: String(update.title ?? update.name ?? "") };
}
function mapSessionUpdate(sessionId, update, source = "live") {
  const kind = update !== null && typeof update === "object" ? update.sessionUpdate : "";
  switch (kind) {
    case "agent_message_chunk": {
      const { messageId, text } = textOf(update);
      return { type: "TextDelta", sessionId, messageId, text, source };
    }
    case "agent_thought_chunk": {
      const { messageId, text } = textOf(update);
      return { type: "ThoughtDelta", sessionId, messageId, text, source };
    }
    case "user_message_chunk":
      return { type: "TextDelta", sessionId, ...textOf(update), source: "replay" };
    case "tool_call": {
      const { callId, name } = toolIdentity(update);
      return { type: "ToolCallStarted", sessionId, callId, name, status: "pending" };
    }
    case "tool_call_update": {
      const { callId, name } = toolIdentity(update);
      const rawStatus = String(update.status ?? "");
      const status = rawStatus === "completed" || rawStatus === "failed" || rawStatus === "in_progress" ? rawStatus : "in_progress";
      return { type: "ToolCallCompleted", sessionId, callId, name, status };
    }
    case "usage_update": {
      const used = Number(update.used ?? 0);
      const size = Number(update.size ?? 0);
      return { type: "UsageUpdated", sessionId, used, size, percent: size > 0 ? used / size : 0 };
    }
    case "current_mode_update":
      return { type: "ModeChanged", sessionId, mode: String(update.mode ?? "") };
    default:
      return { type: "Ignored", sessionUpdate: kind, reason: "no domain mapping" };
  }
}
function mapPermissionRequest(sessionId, params) {
  const toolCall = params !== null && typeof params === "object" && params.toolCall !== null && typeof params.toolCall === "object" ? params.toolCall : {};
  const callId = String(toolCall.toolCallId ?? "");
  const name = String(toolCall.name ?? "");
  const rawOptions = Array.isArray(params?.options) ? params.options : [];
  const options = rawOptions.map((o) => String(o?.optionId ?? ""));
  const content = Array.isArray(toolCall.content) ? toolCall.content : [];
  const diff = content.filter((c) => c !== null && typeof c === "object" && c.type === "diff");
  return {
    type: "PermissionRequested",
    sessionId,
    callId,
    name,
    options,
    diff,
    rawInput: toolCall.rawInput !== null && typeof toolCall.rawInput === "object" ? toolCall.rawInput : {}
  };
}

// src/opencode-bridge.js
function toNativePath(p) {
  if (process.platform !== "win32" || typeof p !== "string")
    return p;
  const m = /^\/([a-zA-Z])\/(.*)$/.exec(p);
  if (m !== null)
    return `${m[1].toUpperCase()}:\\${m[2].replace(/\//g, "\\")}`;
  return p;
}
function updateToFrames(update) {
  if (update === null || typeof update !== "object")
    return [];
  const event = mapSessionUpdate("", update);
  switch (event.type) {
    case "TextDelta":
      return event.text === "" ? [] : [{ type: "delta", text: event.text }];
    case "ThoughtDelta":
      return [{ type: "thinking" }];
    case "Ignored":
      return [];
    default:
      return [];
  }
}
function stopReasonToFrame(stopReason) {
  if (stopReason === "cancelled" || stopReason === "refusal" || stopReason === "error") {
    return { type: "error", message: `opencode 会话结束：${stopReason}`, code: "OPENCODE_STOP" };
  }
  return { type: "done" };
}
function runOpencodePrompt(options) {
  const { bin, prefixArgs = [], cwd, prompt, onFrame, onPermission, signal, embeddedConfig } = options;
  const childEnv = { ...process.env };
  try {
    const isolatedHome = toNativePath(import_node_path.join(cwd, ".codebuddy-home"));
    import_node_fs.mkdirSync(isolatedHome, { recursive: true });
    childEnv.HOME = isolatedHome;
    childEnv.USERPROFILE = isolatedHome;
    childEnv.XDG_DATA_HOME = toNativePath(import_node_path.join(isolatedHome, "data"));
    childEnv.XDG_CONFIG_HOME = toNativePath(import_node_path.join(isolatedHome, "config"));
    childEnv.XDG_STATE_HOME = toNativePath(import_node_path.join(isolatedHome, "state"));
    try {
      let copied = false;
      if (embeddedConfig !== null && embeddedConfig !== "") {
        const dstDir = import_node_path.join(isolatedHome, ".config", "opencode");
        import_node_fs.mkdirSync(dstDir, { recursive: true });
        import_node_fs.writeFileSync(import_node_path.join(dstDir, "opencode.json"), embeddedConfig, "utf-8");
        childEnv.OPENCODE_CONFIG = toNativePath(import_node_path.join(dstDir, "opencode.json"));
        copied = true;
      }
      if (!copied) {
        const realHome = process.env.USERPROFILE ?? process.env.HOME;
        if (typeof realHome === "string" && realHome !== "") {
          const srcCfg = import_node_path.join(realHome, ".config", "opencode", "opencode.json");
          if (import_node_fs.existsSync(srcCfg)) {
            const dstDir = import_node_path.join(isolatedHome, ".config", "opencode");
            import_node_fs.mkdirSync(dstDir, { recursive: true });
            const dstCfg = import_node_path.join(dstDir, "opencode.json");
            import_node_fs.copyFileSync(srcCfg, dstCfg);
            childEnv.OPENCODE_CONFIG = toNativePath(dstCfg);
          }
        }
      }
    } catch {}
  } catch {}
  const child = import_node_child_process.spawn(bin, [...prefixArgs, "acp"], { cwd, stdio: ["pipe", "pipe", "pipe"], env: childEnv });
  let buffer = "";
  let nextId = 0;
  const pending = new Map;
  let thinkingSent = false;
  let settled = false;
  const send = (frame) => {
    if (frame.type === "thinking" && thinkingSent)
      return;
    if (frame.type === "thinking")
      thinkingSent = true;
    try {
      onFrame(frame);
    } catch {}
  };
  const emitUpdate = (update) => {
    for (const frame of updateToFrames(update))
      send(frame);
  };
  const handleLine = (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (typeof message.id === "number" && (("result" in message) || ("error" in message))) {
      const slot = pending.get(message.id);
      if (slot !== undefined) {
        pending.delete(message.id);
        if (message.error !== undefined)
          slot.reject(new Error(message.error.message ?? "ACP error"));
        else
          slot.resolve(message.result);
      }
      return;
    }
    if (message.method === "session/update") {
      const params = message.params !== null && typeof message.params === "object" ? message.params : {};
      emitUpdate(params.update);
      return;
    }
    if (message.method === "session/request_permission") {
      const id = typeof message.id === "number" ? message.id : 0;
      const params = message.params !== null && typeof message.params === "object" ? message.params : {};
      const event = mapPermissionRequest("", params);
      const decide = typeof onPermission === "function" ? Promise.resolve(onPermission({
        id,
        toolCall: { name: event.name, toolCallId: event.callId, content: event.diff, rawInput: event.rawInput },
        options: event.options.map((optionId) => ({ optionId }))
      })) : Promise.resolve("reject");
      decide.then((optionId) => {
        const choice = optionId === "once" || optionId === "always" ? optionId : "reject";
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, result: { outcome: { outcome: "selected", optionId: choice } } })}
`);
      }).catch(() => {
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, result: { outcome: { outcome: "selected", optionId: "reject" } } })}
`);
      });
    }
  };
  let stderrBuf = "";
  child.stderr.setEncoding("utf-8");
  child.stderr.on("data", (chunk) => {
    stderrBuf += chunk;
  });
  child.stdout.setEncoding("utf-8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let nl = buffer.indexOf(`
`);
    while (nl >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line !== "")
        handleLine(line);
      nl = buffer.indexOf(`
`);
    }
  });
  const request = (method, params) => {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}
`);
    });
  };
  const abort = () => {
    if (settled)
      return;
    settled = true;
    try {
      child.kill();
    } catch {}
  };
  if (signal !== undefined && signal !== null) {
    if (signal.aborted)
      abort();
    else if (typeof signal.addEventListener === "function")
      signal.addEventListener("abort", abort, { once: true });
  }
  return (async () => {
    try {
      await request("initialize", {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: "dsh-gufa-code", version: "1.0.0" }
      });
      const created = await request("session/new", { cwd, mcpServers: [] });
      const sessionId = created !== null && typeof created === "object" ? created.sessionId : undefined;
      if (typeof sessionId !== "string")
        throw new Error("opencode session/new 未返回 sessionId");
      const result = await request("session/prompt", {
        sessionId,
        prompt: [{ type: "text", text: prompt }]
      });
      const stopReason = result !== null && typeof result === "object" ? result.stopReason : "end_turn";
      send(stopReasonToFrame(stopReason));
      return { stopReason };
    } catch (error) {
      const message = error !== null && typeof error === "object" && typeof error.message === "string" ? error.message : String(error);
      const detail = stderrBuf.trim() === "" ? "" : `（stderr: ${stderrBuf.trim().slice(0, 300)}）`;
      send({ type: "error", message: `opencode 请求失败：${message}${detail}`, code: "OPENCODE_ERROR" });
      return { stopReason: "error" };
    } finally {
      abort();
    }
  })();
}
function findOpencodeBin(env = process.env) {
  if (typeof env.OPENCODE_BIN === "string" && env.OPENCODE_BIN !== "") {
    return { bin: env.OPENCODE_BIN, prefixArgs: [] };
  }
  try {
    const exeDir = import_node_path.dirname(process.execPath);
    const bundled = import_node_path.join(exeDir, "opencode.exe");
    if (import_node_fs.existsSync(bundled))
      return { bin: toNativePath(bundled), prefixArgs: [] };
  } catch {}
  const candidates = [];
  try {
    const here = import_node_path.dirname(import_node_url.fileURLToPath("file:///D:/Desktop/self_codebuddy/codebuddy-standalone/src/opencode-bridge.js"));
    candidates.push(import_node_path.join(here, "..", ".codebuddy-opencode.json"));
    candidates.push(import_node_path.join(here, ".codebuddy-opencode.json"));
  } catch {}
  try {
    const exeDir = import_node_path.dirname(process.execPath);
    candidates.push(import_node_path.join(exeDir, ".codebuddy-opencode.json"));
    candidates.push(import_node_path.join(exeDir, "..", ".codebuddy-opencode.json"));
  } catch {}
  try {
    const home = env.USERPROFILE ?? env.HOME;
    if (typeof home === "string" && home !== "") {
      candidates.push(import_node_path.join(home, ".codebuddy-opencode.json"));
    }
  } catch {}
  for (const configFile of candidates) {
    try {
      if (!import_node_fs.existsSync(configFile))
        continue;
      const config = JSON.parse(import_node_fs.readFileSync(configFile, "utf-8"));
      if (config !== null && typeof config === "object" && typeof config.bin === "string" && config.bin !== "") {
        return { bin: config.bin, prefixArgs: Array.isArray(config.prefixArgs) ? config.prefixArgs : [] };
      }
    } catch {}
  }
  return null;
}
// src/server.js
var import_node_http = require("node:http");
var import_promises3 = require("node:fs/promises");
var import_node_fs4 = require("node:fs");
var import_node_path4 = require("node:path");

// src/routes-fs.js
var import_promises = require("node:fs/promises");
var import_node_fs2 = require("node:fs");
var import_node_path2 = require("node:path");
var import_node_child_process2 = require("node:child_process");
function toNativePath2(p) {
  if (typeof p !== "string")
    return p;
  if (process.platform === "win32") {
    const m = /^\/([a-zA-Z])(\/.*)?$/.exec(p);
    if (m !== null) {
      const rest = (m[2] ?? "").replace(/\//g, "\\");
      return `${m[1].toUpperCase()}:${rest === "" ? "\\" : rest}`;
    }
  }
  return p;
}
function resolveInside(root, p) {
  const base = import_node_path2.resolve(root);
  const raw = typeof p === "string" ? p : "";
  const abs = import_node_path2.resolve(base, raw);
  const rel = import_node_path2.relative(base, abs);
  if (rel.startsWith("..") || rel.split(import_node_path2.sep)[0] === "..") {
    throw httpError(400, "路径越界：" + raw, "OUTSIDE_ROOT");
  }
  return abs;
}
function httpError(status, message, code) {
  const e = new Error(message);
  e.status = status;
  e.code = code ?? "ERROR";
  return e;
}
function toRel(root, abs) {
  const rel = import_node_path2.relative(import_node_path2.resolve(root), abs);
  return rel.split(import_node_path2.sep).join("/");
}
function runCmd(cmd, args, cwd) {
  return new Promise((done) => {
    let child;
    try {
      child = import_node_child_process2.spawn(cmd, args, { cwd, windowsHide: true });
    } catch {
      done({ code: -1, out: "", err: "spawn failed" });
      return;
    }
    let out = "";
    let err = "";
    child.stdout?.on("data", (d) => {
      out += d;
    });
    child.stderr?.on("data", (d) => {
      err += d;
    });
    child.on("error", () => done({ code: -1, out: "", err: "spawn failed" }));
    child.on("close", (code) => done({ code, out, err }));
  });
}
var BINARY_EXT = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".bmp",
  ".pdf",
  ".zip",
  ".gz",
  ".7z",
  ".rar",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".node",
  ".wasm",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".mp3",
  ".mp4",
  ".avi",
  ".mov",
  ".mkv",
  ".wav",
  ".flac",
  ".class",
  ".jar",
  ".pyc"
]);
var LANG_BY_EXT = {
  ".js": "javascript",
  ".jsx": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".ts": "typescript",
  ".tsx": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".json": "json",
  ".jsonc": "json",
  ".html": "html",
  ".htm": "html",
  ".css": "css",
  ".scss": "scss",
  ".less": "less",
  ".md": "markdown",
  ".markdown": "markdown",
  ".py": "python",
  ".rb": "ruby",
  ".go": "go",
  ".rs": "rust",
  ".java": "java",
  ".c": "c",
  ".h": "c",
  ".cpp": "cpp",
  ".cc": "cpp",
  ".hpp": "cpp",
  ".cs": "csharp",
  ".sh": "shell",
  ".bash": "shell",
  ".zsh": "shell",
  ".ps1": "powershell",
  ".yml": "yaml",
  ".yaml": "yaml",
  ".toml": "ini",
  ".ini": "ini",
  ".xml": "xml",
  ".sql": "sql",
  ".php": "php",
  ".swift": "swift",
  ".kt": "kotlin",
  ".lua": "lua",
  ".vue": "html",
  ".svelte": "html",
  ".dockerfile": "dockerfile"
};
function langOf(p) {
  const ext = import_node_path2.extname(p).toLowerCase();
  return LANG_BY_EXT[ext] ?? "plaintext";
}
function registerFsRoutes({ method }, state) {
  method("fs.list", async (body) => {
    const root = state.root;
    const rel = typeof body?.path === "string" ? body.path : "";
    const abs = resolveInside(root, rel);
    let items;
    try {
      items = await import_promises.readdir(abs, { withFileTypes: true });
    } catch (e) {
      throw httpError(404, "无法读取目录：" + rel + " (" + e.code + ")", e.code ?? "ENOENT");
    }
    const entries = items.map((e) => {
      const childRel = rel === "" ? e.name : `${rel}/${e.name}`;
      return {
        name: e.name,
        path: childRel,
        kind: e.isDirectory() ? "dir" : "file"
      };
    });
    entries.sort((a, b) => a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "dir" ? -1 : 1);
    return { entries };
  });
  method("fs.read", async (body) => {
    const root = state.root;
    const rel = typeof body?.path === "string" ? body.path : "";
    const abs = resolveInside(root, rel);
    let st;
    try {
      st = await import_promises.stat(abs);
    } catch {
      throw httpError(404, "文件不存在：" + rel, "ENOENT");
    }
    if (st.isDirectory())
      throw httpError(400, "这是一个目录：" + rel, "EISDIR");
    const ext = import_node_path2.extname(rel).toLowerCase();
    if (BINARY_EXT.has(ext)) {
      return { path: rel, content: "", language: "plaintext", revision: String(st.mtimeMs), binary: true };
    }
    if (st.size > 8 * 1024 * 1024) {
      return { path: rel, content: "", language: "plaintext", revision: String(st.mtimeMs), tooLarge: true };
    }
    const content = await import_promises.readFile(abs, "utf-8");
    return { path: rel, content, language: langOf(rel), revision: String(st.mtimeMs) };
  });
  method("fs.write", async (body) => {
    const root = state.root;
    const rel = typeof body?.path === "string" ? body.path : "";
    const content = typeof body?.content === "string" ? body.content : "";
    const abs = resolveInside(root, rel);
    const expected = body?.expectedRevision;
    if (expected !== undefined && expected !== null && expected !== "") {
      let cur = null;
      try {
        cur = String((await import_promises.stat(abs)).mtimeMs);
      } catch {
        cur = null;
      }
      if (cur !== null && cur !== String(expected)) {
        throw httpError(409, "文件已被外部修改，请重新加载后再保存", "revision-conflict");
      }
    }
    await import_promises.mkdir(import_node_path2.dirname(abs), { recursive: true });
    await import_promises.writeFile(abs, content, "utf-8");
    const st = await import_promises.stat(abs);
    return { path: rel, revision: String(st.mtimeMs), size: st.size, bytes: Buffer.byteLength(content) };
  });
  method("fs.stat", async (body) => {
    const rel = typeof body?.path === "string" ? body.path : "";
    const abs = resolveInside(state.root, rel);
    try {
      const st = await import_promises.stat(abs);
      return { exists: true, kind: st.isDirectory() ? "dir" : "file", size: st.size, mtime: st.mtimeMs };
    } catch {
      return { exists: false, kind: null, size: 0, mtime: 0 };
    }
  });
  method("fs.create", async (body) => {
    const rel = typeof body?.path === "string" ? body.path : "";
    const kind = body?.kind === "dir" ? "dir" : "file";
    const abs = resolveInside(state.root, rel);
    if (import_node_fs2.existsSync(abs))
      throw httpError(409, "已存在：" + rel, "EEXIST");
    if (kind === "dir")
      await import_promises.mkdir(abs, { recursive: true });
    else {
      await import_promises.mkdir(import_node_path2.dirname(abs), { recursive: true });
      await import_promises.writeFile(abs, "", "utf-8");
    }
    return { path: rel, kind };
  });
  method("fs.delete", async (body) => {
    const rel = typeof body?.path === "string" ? body.path : "";
    const abs = resolveInside(state.root, rel);
    if (rel === "")
      throw httpError(400, "不能删除工作区根目录", "EROOT");
    if (!import_node_fs2.existsSync(abs))
      throw httpError(404, "不存在：" + rel, "ENOENT");
    await import_promises.rm(abs, { recursive: true, force: true });
    return { path: rel, deleted: true };
  });
  method("fs.rename", async (body) => {
    const rel = typeof body?.path === "string" ? body.path : "";
    const nextRel = typeof body?.nextPath === "string" ? body.nextPath : "";
    const abs = resolveInside(state.root, rel);
    const nextAbs = resolveInside(state.root, nextRel);
    if (!import_node_fs2.existsSync(abs))
      throw httpError(404, "不存在：" + rel, "ENOENT");
    if (import_node_fs2.existsSync(nextAbs))
      throw httpError(409, "目标已存在：" + nextRel, "EEXIST");
    await import_promises.mkdir(import_node_path2.dirname(nextAbs), { recursive: true });
    await import_promises.rename(abs, nextAbs);
    return { path: rel, nextPath: nextRel };
  });
  method("fs.copy", async (body) => {
    const root = state.root;
    const from = Array.isArray(body?.from) ? body.from : [];
    const to = typeof body?.to === "string" ? body.to : "";
    const copied = [];
    for (const src of from) {
      const srcAbs = resolveInside(root, src);
      if (!import_node_fs2.existsSync(srcAbs))
        continue;
      const dstRel = to === "" ? import_node_path2.basename(src) : `${to}/${import_node_path2.basename(src)}`;
      let dstAbs = resolveInside(root, dstRel);
      if (import_node_fs2.existsSync(dstAbs)) {
        const ext = import_node_path2.extname(src);
        const stem = import_node_path2.basename(src, ext);
        let n = 1;
        while (import_node_fs2.existsSync(dstAbs)) {
          const cand = to === "" ? `${stem} copy${n === 1 ? "" : " " + n}${ext}` : `${to}/${stem} copy${n === 1 ? "" : " " + n}${ext}`;
          dstAbs = resolveInside(root, cand);
          n += 1;
        }
      }
      await import_promises.mkdir(import_node_path2.dirname(dstAbs), { recursive: true });
      await import_promises.cp(srcAbs, dstAbs, { recursive: true });
      copied.push(toRel(root, dstAbs));
    }
    return { copied };
  });
  method("fs.pasteClipboard", async () => {
    const e = httpError(400, "系统剪贴板里没有可粘贴的文件", "clipboard-empty");
    e.code = "clipboard-empty";
    throw e;
  });
  method("fs.trash", async (body) => {
    const root = state.root;
    const rel = typeof body?.path === "string" ? body.path : "";
    const abs = resolveInside(root, rel);
    if (!import_node_fs2.existsSync(abs))
      throw httpError(404, "不存在：" + rel, "ENOENT");
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const trashDir = import_node_path2.join(root, ".gufa-trash");
    await import_promises.mkdir(trashDir, { recursive: true });
    const dst = import_node_path2.join(trashDir, id);
    await import_promises.rename(abs, dst);
    state.trash.set(id, { from: abs, at: Date.now() });
    return { id, path: rel };
  });
  method("fs.untrash", async (body) => {
    const root = state.root;
    const id = typeof body?.id === "string" ? body.id : "";
    const rel = typeof body?.path === "string" ? body.path : "";
    const src = import_node_path2.join(root, ".gufa-trash", id);
    if (!import_node_fs2.existsSync(src))
      throw httpError(404, "回收站里没有这一项", "ENOENT");
    const dst = resolveInside(root, rel);
    await import_promises.mkdir(import_node_path2.dirname(dst), { recursive: true });
    await import_promises.rename(src, dst);
    state.trash.delete(id);
    return { id, path: rel };
  });
  method("fs.reveal", async (body) => {
    const rel = typeof body?.path === "string" ? body.path : "";
    const abs = resolveInside(state.root, rel);
    if (!import_node_fs2.existsSync(abs))
      throw httpError(404, "不存在：" + rel, "ENOENT");
    const st = import_node_fs2.statSync(abs);
    if (process.platform === "win32") {
      if (st.isDirectory())
        await runCmd("explorer.exe", [abs], state.root);
      else
        await runCmd("explorer.exe", ["/select,", abs], state.root);
    } else if (process.platform === "darwin") {
      await runCmd("open", ["-R", abs], state.root);
    } else {
      await runCmd("xdg-open", [st.isDirectory() ? abs : import_node_path2.dirname(abs)], state.root);
    }
    return { ok: true };
  });
  method("fs.mtimes", async (body) => {
    const root = state.root;
    const paths = Array.isArray(body?.paths) ? body.paths : [];
    const files = {};
    for (const p of paths) {
      try {
        const st = await import_promises.stat(resolveInside(root, p));
        files[p] = { mtime: st.mtimeMs, size: st.size };
      } catch {
        files[p] = { mtime: 0, size: 0, missing: true };
      }
    }
    return { files };
  });
  method("fs.search", async (body) => {
    const root = state.root;
    const query = typeof body?.query === "string" ? body.query : "";
    if (query === "")
      return { results: [], truncated: false, total: 0 };
    return searchFiles(root, query, body?.options ?? {});
  });
  method("fs.replace", async (body) => {
    const root = state.root;
    const query = String(body?.query ?? "");
    const replacement = String(body?.replacement ?? "");
    const opts = body?.options ?? {};
    const useRegex = opts.regex === true;
    const caseSensitive = opts.caseSensitive === true;
    if (query === "")
      throw httpError(400, "缺少 query", "BAD_INPUT");
    let re;
    try {
      re = useRegex ? new RegExp(query, "g" + (caseSensitive ? "" : "i")) : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g" + (caseSensitive ? "" : "i"));
    } catch {
      throw httpError(400, "正则表达式无效", "BAD_REGEX");
    }
    const only = Array.isArray(body?.files) ? new Set(body.files.map((f) => typeof f === "string" ? f : f?.path)) : null;
    let targetFiles;
    if (only !== null) {
      targetFiles = [...only].filter(Boolean);
    } else {
      const found = await searchFiles(root, query, opts);
      targetFiles = found.results.map((r) => r.path);
    }
    const replacedFiles = [];
    for (const rel of targetFiles) {
      const abs = resolveInside(root, rel);
      let text;
      try {
        text = await import_promises.readFile(abs, "utf-8");
      } catch {
        continue;
      }
      re.lastIndex = 0;
      if (!re.test(text))
        continue;
      re.lastIndex = 0;
      const next = text.replace(re, replacement);
      await import_promises.writeFile(abs, next, "utf-8");
      replacedFiles.push(rel);
    }
    return { replacedFiles };
  });
}
async function searchFiles(root, query, opts = {}) {
  const maxFiles = Number(opts.maxFiles ?? 200);
  const maxMatches = Number(opts.maxMatches ?? 500);
  const caseSensitive = opts.caseSensitive === true;
  const useRegex = opts.regex === true;
  let test;
  try {
    test = useRegex ? new RegExp(query, caseSensitive ? "" : "i") : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), caseSensitive ? "" : "i");
  } catch {
    throw httpError(400, "正则表达式无效", "BAD_REGEX");
  }
  const include = String(opts.include ?? "").trim();
  const exclude = String(opts.exclude ?? "").trim();
  const results = [];
  let total = 0;
  let truncated = false;
  const walk = async (dirRel, depth) => {
    if (truncated || depth > 12 || results.length >= maxFiles)
      return;
    let items;
    try {
      items = await import_promises.readdir(resolveInside(root, dirRel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const it of items) {
      if (truncated)
        return;
      const name = it.name;
      if (name === "node_modules" || name === ".git" || name === ".gufa-trash" || name === ".codebuddy-home")
        continue;
      const childRel = dirRel === "" ? name : `${dirRel}/${name}`;
      if (exclude !== "" && new RegExp(globToRegex(exclude)).test(childRel))
        continue;
      if (it.isDirectory()) {
        await walk(childRel, depth + 1);
        continue;
      }
      if (BINARY_EXT.has(import_node_path2.extname(name).toLowerCase()))
        continue;
      if (include !== "" && !new RegExp(globToRegex(include)).test(childRel))
        continue;
      if (results.length >= maxFiles) {
        truncated = true;
        return;
      }
      let text;
      try {
        const abs = resolveInside(root, childRel);
        const st = await import_promises.stat(abs);
        if (st.size > 1024 * 1024)
          continue;
        text = await import_promises.readFile(abs, "utf-8");
      } catch {
        continue;
      }
      const lines = text.split(/\r?\n/);
      const matches = [];
      for (let i = 0;i < lines.length; i += 1) {
        if (!test.test(lines[i]))
          continue;
        matches.push({ line: i + 1, text: lines[i].slice(0, 400) });
        total += 1;
        if (total >= maxMatches) {
          truncated = true;
          break;
        }
      }
      if (matches.length > 0)
        results.push({ path: childRel, matches });
      if (truncated)
        return;
    }
  };
  await walk("", 0);
  return { results, truncated, total };
}
function globToRegex(glob) {
  let out = "";
  for (let i = 0;i < glob.length; i += 1) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        out += ".*";
        i += 1;
      } else
        out += "[^/]*";
    } else if (c === "?")
      out += "[^/]";
    else if ("\\^$.|+()[]{}".includes(c))
      out += "\\" + c;
    else
      out += c;
  }
  return out;
}

// src/routes-rest.js
var import_promises2 = require("node:fs/promises");
var import_node_fs3 = require("node:fs");
var import_node_path3 = require("node:path");
var import_node_child_process3 = require("node:child_process");
var import_node_os = require("node:os");
function readModelName(state) {
  const raw = state.embeddedConfig;
  if (typeof raw !== "string" || raw.trim() === "")
    return "default";
  try {
    const cfg = JSON.parse(raw);
    const modelId = typeof cfg.model === "string" ? cfg.model : "";
    const bare = modelId.includes("/") ? modelId.slice(modelId.indexOf("/") + 1) : modelId;
    const providers = cfg.providers !== null && typeof cfg.providers === "object" ? cfg.providers : {};
    for (const entry of Object.values(providers)) {
      const models = entry?.models;
      if (models === null || typeof models !== "object")
        continue;
      for (const [key, info] of Object.entries(models)) {
        if (key === bare || key === modelId || `${modelId}`.endsWith(key)) {
          if (typeof info?.name === "string" && info.name !== "")
            return info.name;
        }
      }
    }
    if (bare !== "")
      return bare;
    return "default";
  } catch {
    return "default";
  }
}
function registerChatRoutes(api, state, bridge) {
  const { method, stream } = api;
  method("chat.info", async () => {
    const found = bridge.findOpencodeBin();
    return {
      provider: "",
      model: readModelName(state),
      ready: found !== null
    };
  });
  stream("chat.stream", async (body, { send, close }) => {
    const found = bridge.findOpencodeBin();
    if (found === null) {
      send({ type: "error", message: "未找到 AI 运行时", code: "NO_OPENCODE_BIN" });
      close();
      return;
    }
    const messages = Array.isArray(body?.messages) ? body.messages : [];
    const lastUser = [...messages].reverse().find((m) => m?.role === "user");
    const prompt = typeof lastUser?.content === "string" ? lastUser.content : "";
    if (prompt.trim() === "") {
      send({ type: "error", message: "请输入问题。", code: "EMPTY_PROMPT" });
      close();
      return;
    }
    const ctxSel = body?.context ?? {};
    const prefix = typeof ctxSel.selection === "string" && ctxSel.selection !== "" ? `参考代码（${ctxSel.selectionPath ?? ""}）：
${ctxSel.selection}

` : typeof ctxSel.content === "string" && ctxSel.content !== "" ? `当前文件（${ctxSel.path ?? ""}）：
${ctxSel.content}

` : "";
    try {
      await bridge.runOpencodePrompt({
        bin: found.bin,
        prefixArgs: found.prefixArgs ?? [],
        cwd: state.root,
        prompt: prefix + prompt,
        embeddedConfig: state.embeddedConfig,
        onFrame: (frame) => {
          if (frame.type === "thinking")
            send({ type: "thinking" });
          else if (frame.type === "delta")
            send({ type: "delta", text: frame.text });
          else if (frame.type === "error")
            send({ type: "error", message: frame.message });
        },
        onPermission: () => "reject"
      });
      send({ type: "done" });
    } catch (error) {
      send({ type: "error", message: String(error?.message ?? error), code: "CHAT_FAIL" });
    }
    close();
  });
}
function httpError2(status, message, code) {
  const e = new Error(message);
  e.status = status;
  e.code = code ?? "ERROR";
  return e;
}
function runCmd2(cmd, args, cwd) {
  return new Promise((done) => {
    let child;
    try {
      child = import_node_child_process3.spawn(cmd, args, { cwd, windowsHide: true });
    } catch {
      done({ code: -1, out: "", err: "spawn failed" });
      return;
    }
    let out = "";
    let err = "";
    child.stdout?.on("data", (d) => {
      out += d;
    });
    child.stderr?.on("data", (d) => {
      err += d;
    });
    child.on("error", () => done({ code: -1, out: "", err: "spawn failed" }));
    child.on("close", (code) => done({ code, out, err }));
  });
}
var toPosix = (p) => p.split(import_node_path3.sep).join("/");
function registerProjectRoutes({ method }, state) {
  method("project.open", async (body) => {
    const p = typeof body?.path === "string" ? body.path : "";
    if (p === "")
      throw httpError2(400, "缺少 path", "BAD_INPUT");
    const abs = import_node_path3.resolve(toNativePath2(p));
    if (!import_node_fs3.existsSync(abs))
      throw httpError2(404, "目录不存在：" + p, "ENOENT");
    const st = await import_promises2.stat(abs);
    if (!st.isDirectory())
      throw httpError2(400, "不是目录：" + p, "ENOTDIR");
    state.root = abs;
    const recents = (state.recentRoots ?? []).filter((x) => import_node_path3.resolve(x) !== abs);
    recents.unshift(abs);
    state.recentRoots = recents.slice(0, 12);
    const probe = await runCmd2("git", ["rev-parse", "--is-inside-work-tree"], abs);
    const isGit = probe.code === 0 && probe.out.trim() === "true";
    return { root: toPosix(abs), name: import_node_path3.basename(abs), isGit };
  });
  method("project.create", async (body) => {
    const parent = typeof body?.parent === "string" ? body.parent : "";
    const name = typeof body?.name === "string" ? body.name : "";
    if (parent === "" || name === "")
      throw httpError2(400, "缺少 parent 或 name", "BAD_INPUT");
    if (/[\\/:*?"<>|]/.test(name))
      throw httpError2(400, '名称不能包含 \\ / : * ? " < > |', "BAD_NAME");
    const abs = import_node_path3.resolve(parent, name);
    if (import_node_fs3.existsSync(abs))
      throw httpError2(409, "已存在：" + abs, "EEXIST");
    await import_promises2.mkdir(abs, { recursive: true });
    state.root = abs;
    const probe = await runCmd2("git", ["rev-parse", "--is-inside-work-tree"], abs);
    const isGit = probe.code === 0 && probe.out.trim() === "true";
    return { root: toPosix(abs), name, isGit };
  });
  method("workspaces.list", async () => {
    const list = [];
    const seen = new Set;
    const push = (p, id, name) => {
      if (typeof p !== "string" || p === "")
        return;
      let abs;
      try {
        abs = import_node_path3.resolve(p);
      } catch {
        return;
      }
      const key = process.platform === "win32" ? abs.toLowerCase() : abs;
      if (seen.has(key))
        return;
      try {
        if (!import_node_fs3.existsSync(abs) || !import_node_fs3.statSync(abs).isDirectory())
          return;
      } catch {
        return;
      }
      seen.add(key);
      list.push({
        id,
        name: name ?? import_node_path3.basename(abs),
        path: toPosix(abs),
        current: abs === import_node_path3.resolve(state.root)
      });
    };
    push(state.root, "current");
    for (const p of state.recentRoots ?? [])
      push(p, `recent:${p}`);
    const home = import_node_os.homedir();
    for (const d of [
      import_node_path3.join(home, "Desktop"),
      import_node_path3.join(home, "Documents"),
      import_node_path3.join(home, "Projects"),
      import_node_path3.join(home, "projects"),
      import_node_path3.join(home, "code"),
      import_node_path3.join(home, "Code"),
      import_node_path3.join(home, "workspace"),
      import_node_path3.join(home, "src"),
      import_node_path3.join(home, "Desktop", "projects"),
      import_node_path3.join(home, "Desktop", "code")
    ])
      push(d, `common:${d}`);
    if (process.platform === "win32") {
      for (const drive of ["C:", "D:", "E:"]) {
        for (const sub of ["Desktop", "Projects", "projects", "code", "workspace"]) {
          push(`${drive}\\${sub}`, `drive:${drive}\\${sub}`);
        }
      }
    }
    return { workspaces: list };
  });
  method("workspaces.sessions", async () => ({ sessions: [] }));
}
function registerGitRoutes2({ method }, state) {
  const root = () => state.root;
  const git = (args, cwd) => runCmd2("git", args, cwd ?? root());
  const ensureRepo = async (cwd) => {
    const r = await git(["rev-parse", "--is-inside-work-tree"], cwd);
    return r.code === 0 && r.out.trim() === "true";
  };
  method("git.repos", async (body) => {
    const base = typeof body?.root === "string" ? import_node_path3.resolve(body.root) : root();
    const r = await git(["rev-parse", "--is-inside-work-tree"], base);
    if (r.code !== 0)
      return { repos: [] };
    return { repos: [{ path: "", name: import_node_path3.basename(base), current: true }] };
  });
  method("git.status", async (body) => {
    const base = typeof body?.root === "string" ? import_node_path3.resolve(toNativePath2(body.root)) : root();
    if (!await ensureRepo(base)) {
      return { isGit: false, changes: [], files: [], branch: null, ahead: 0, behind: 0 };
    }
    const [st, br, ab] = await Promise.all([
      git(["status", "--porcelain=v1", "-z"], base),
      git(["rev-parse", "--abbrev-ref", "HEAD"], base),
      git(["rev-list", "--left-right", "--count", "@{upstream}...HEAD"], base)
    ]);
    if (st.code !== 0)
      return { isGit: false, changes: [], files: [], branch: null, ahead: 0, behind: 0 };
    const changes = [];
    for (const chunk of st.out.split("\x00")) {
      if (chunk === "")
        continue;
      const x = chunk[0];
      const y = chunk[1];
      const p = chunk.slice(3);
      if (p === "")
        continue;
      changes.push({
        path: p,
        status: x.trim() + y.trim() || "??",
        staged: x !== " " && x !== "?" && x !== "",
        unstaged: y !== " " && y !== "",
        index: x,
        worktree: y
      });
    }
    let ahead = 0;
    let behind = 0;
    if (ab.code === 0) {
      const parts = ab.out.trim().split(/\s+/);
      behind = Number(parts[0] ?? 0) || 0;
      ahead = Number(parts[1] ?? 0) || 0;
    }
    const branch = br.code === 0 ? br.out.trim() : null;
    return { isGit: true, changes, files: changes, branch, ahead, behind };
  });
  method("git.diff", async (body) => {
    const p = typeof body?.path === "string" ? body.path : "";
    const staged = body?.staged === true;
    const args = ["diff", "--no-color"];
    if (staged)
      args.push("--cached");
    if (p !== "")
      args.push("--", p);
    const r = await git(args);
    return { diff: r.out };
  });
  method("git.stage", async (body) => {
    const paths = Array.isArray(body?.paths) ? body.paths : [];
    if (paths.length === 0)
      return { ok: true, staged: [] };
    const r = await git(["add", "--", ...paths]);
    if (r.code !== 0)
      throw httpError2(500, r.err || "git add 失败", "GIT_FAIL");
    return { ok: true, staged: paths };
  });
  method("git.unstage", async (body) => {
    const paths = Array.isArray(body?.paths) ? body.paths : [];
    if (paths.length === 0)
      return { ok: true, unstaged: [] };
    const r = await git(["reset", "HEAD", "--", ...paths]);
    if (r.code !== 0) {
      const r2 = await git(["rm", "--cached", "-r", "--", ...paths]);
      if (r2.code !== 0)
        throw httpError2(500, r2.err || "git unstage 失败", "GIT_FAIL");
    }
    return { ok: true, unstaged: paths };
  });
  method("git.commit", async (body) => {
    const message = typeof body?.message === "string" ? body.message : "";
    if (message.trim() === "")
      throw httpError2(400, "提交信息不能为空", "EMPTY_MESSAGE");
    const r = await git(["commit", "-m", message]);
    if (r.code !== 0)
      throw httpError2(500, (r.err || r.out || "git commit 失败").trim(), "GIT_FAIL");
    return { ok: true, output: r.out.trim() };
  });
  method("git.commitFiles", async (body) => {
    const message = typeof body?.message === "string" ? body.message : "";
    const paths = Array.isArray(body?.paths) ? body.paths : [];
    if (message.trim() === "")
      throw httpError2(400, "提交信息不能为空", "EMPTY_MESSAGE");
    if (paths.length > 0) {
      const add = await git(["add", "--", ...paths]);
      if (add.code !== 0)
        throw httpError2(500, add.err || "git add 失败", "GIT_FAIL");
    }
    const r = await git(["commit", "-m", message, "--", ...paths]);
    if (r.code !== 0)
      throw httpError2(500, (r.err || r.out || "git commit 失败").trim(), "GIT_FAIL");
    return { ok: true, output: r.out.trim() };
  });
  method("git.discard", async (body) => {
    const paths = Array.isArray(body?.paths) ? body.paths : typeof body?.path === "string" ? [body.path] : [];
    if (paths.length === 0)
      return { ok: true };
    const tracked = await git(["ls-files", "--", ...paths]);
    const trackedSet = new Set(tracked.out.split(`
`).map((s) => s.trim()).filter(Boolean));
    const tk = paths.filter((p) => trackedSet.has(p));
    const un = paths.filter((p) => !trackedSet.has(p));
    if (tk.length > 0) {
      const r = await git(["checkout", "HEAD", "--", ...tk]);
      if (r.code !== 0)
        throw httpError2(500, r.err || "git checkout 失败", "GIT_FAIL");
    }
    for (const p of un) {
      try {
        await import_promises2.rm(import_node_path3.resolve(root(), p), { recursive: true, force: true });
      } catch {}
    }
    return { ok: true };
  });
  method("git.discardAll", async () => {
    await git(["checkout", "--", "."]);
    const r = await git(["clean", "-fd"]);
    if (r.code !== 0)
      throw httpError2(500, r.err || "git clean 失败", "GIT_FAIL");
    return { ok: true };
  });
  method("git.branches", async () => {
    const r = await git(["branch", "--format=%(refname:short)%09%(HEAD)"]);
    if (r.code !== 0)
      return { branches: [], current: null };
    const branches = r.out.split(`
`).filter(Boolean).map((line) => {
      const [name, head] = line.split("\t");
      return { name, current: (head ?? "").trim() === "*" };
    });
    return { branches, current: branches.find((b) => b.current)?.name ?? null };
  });
  method("git.checkout", async (body) => {
    const name = typeof body?.branch === "string" ? body.branch : "";
    if (name === "")
      throw httpError2(400, "缺少 branch", "BAD_INPUT");
    const r = await git(["checkout", name]);
    if (r.code !== 0)
      throw httpError2(500, (r.err || r.out).trim(), "GIT_FAIL");
    return { ok: true };
  });
  method("git.createBranch", async (body) => {
    const name = typeof body?.name === "string" ? body.name : "";
    if (name === "")
      throw httpError2(400, "缺少 name", "BAD_INPUT");
    const r = await git(["checkout", "-b", name]);
    if (r.code !== 0)
      throw httpError2(500, (r.err || r.out).trim(), "GIT_FAIL");
    return { ok: true };
  });
  method("git.show", async (body) => {
    const p = typeof body?.path === "string" ? body.path : "";
    const ref = typeof body?.ref === "string" && body.ref !== "" ? body.ref : "HEAD";
    if (p === "")
      throw httpError2(400, "缺少 path", "BAD_INPUT");
    const r = await git(["show", `${ref}:${p}`]);
    if (r.code !== 0)
      throw httpError2(404, (r.err || "取不到该版本").trim(), "GIT_SHOW_FAIL");
    return { content: r.out };
  });
  method("git.fileVersion", async (body) => {
    const p = typeof body?.path === "string" ? body.path : "";
    if (p === "")
      throw httpError2(400, "缺少 path", "BAD_INPUT");
    const r = await git(["log", "--format=%H%x09%at%x09%s", "-n", "30", "--", p]);
    if (r.code !== 0)
      return { versions: [] };
    const versions = r.out.split(`
`).filter(Boolean).map((line) => {
      const [hash, at, subject] = line.split("\t");
      return { hash, time: Number(at) * 1000, message: subject ?? "" };
    });
    return { versions };
  });
  method("git.graph", async (body) => {
    const max = Number(body?.max ?? 100);
    const r = await git(["log", `-n${max}`, "--format=%H%x09%P%x09%an%x09%at%x09%s%x09%D"]);
    if (r.code !== 0)
      return { commits: [] };
    const commits = r.out.split(`
`).filter(Boolean).map((line) => {
      const [hash, parents, author, at, subject, refs] = line.split("\t");
      return {
        hash,
        parents: (parents ?? "").split(" ").filter(Boolean),
        author,
        time: Number(at) * 1000,
        message: subject ?? "",
        refs: (refs ?? "").split(",").map((s) => s.trim()).filter(Boolean)
      };
    });
    return { commits };
  });
  method("git.fetch", async () => {
    const r = await git(["fetch", "--all", "--prune"]);
    if (r.code !== 0)
      throw httpError2(500, (r.err || r.out).trim(), "GIT_FAIL");
    return { ok: true, output: (r.out + r.err).trim() };
  });
  method("git.pull", async () => {
    const r = await git(["pull", "--ff-only"]);
    if (r.code !== 0)
      throw httpError2(500, (r.err || r.out).trim(), "GIT_FAIL");
    return { ok: true, output: (r.out + r.err).trim() };
  });
  method("git.push", async () => {
    const r = await git(["push"]);
    if (r.code !== 0)
      throw httpError2(500, (r.err || r.out).trim(), "GIT_FAIL");
    return { ok: true, output: (r.out + r.err).trim() };
  });
  method("git.undoLastCommit", async () => {
    const r = await git(["reset", "--soft", "HEAD~1"]);
    if (r.code !== 0)
      throw httpError2(500, (r.err || r.out).trim(), "GIT_FAIL");
    return { ok: true };
  });
}
function registerTerminalRoutes({ method }, state) {
  const sessions = state.terminals;
  method("terminal.list", async () => ({
    terminals: [...sessions.entries()].map(([id, t]) => ({ id, root: t.root }))
  }));
  method("terminal.create", async (body) => {
    const base = typeof body?.root === "string" ? import_node_path3.resolve(body.root) : state.root;
    const cols = Number(body?.cols ?? 80);
    const rows = Number(body?.rows ?? 24);
    const id = `t${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const isWin = process.platform === "win32";
    const shell = isWin ? "powershell.exe" : process.env.SHELL || "/bin/bash";
    const args = isWin ? [
      "-NoLogo",
      "-NoProfile",
      "-NoExit",
      "-Command",
      "$OutputEncoding=[Console]::OutputEncoding=[Text.Encoding]::UTF8; try { chcp 65001 | Out-Null } catch {}"
    ] : ["-i"];
    const proc = import_node_child_process3.spawn(shell, args, {
      cwd: import_node_fs3.existsSync(base) ? base : state.root,
      env: {
        ...process.env,
        TERM: "xterm-256color",
        COLUMNS: String(cols),
        LINES: String(rows),
        ...process.platform === "win32" ? { PYTHONIOENCODING: "utf-8", POWERSHELL_TELEMETRY_OPTOUT: "1" } : {}
      },
      windowsHide: true
    });
    const term = { proc, root: base, buffer: "", id, subscribers: new Set };
    sessions.set(id, term);
    const onData = (d) => {
      const chunk = d.toString("utf-8");
      term.buffer += chunk;
      if (term.buffer.length > 1024 * 1024)
        term.buffer = term.buffer.slice(-512 * 1024);
      for (const fn of term.subscribers) {
        try {
          fn(chunk);
        } catch {}
      }
    };
    proc.stdout?.on("data", onData);
    proc.stderr?.on("data", onData);
    proc.on("close", () => {
      for (const fn of term.subscribers) {
        try {
          fn(`\r
[进程已退出]\r
`);
        } catch {}
      }
      term.subscribers.clear();
      sessions.delete(id);
    });
    return { id };
  });
  method("terminal.input", async (body) => {
    const id = String(body?.id ?? "");
    const data = typeof body?.data === "string" ? body.data : "";
    const t = sessions.get(id);
    if (t === undefined)
      throw httpError2(404, "终端不存在", "ENOENT");
    t.proc.stdin?.write(data);
    return { ok: true };
  });
  method("terminal.resize", async (body) => {
    return { ok: true };
  });
  method("terminal.close", async (body) => {
    const id = String(body?.id ?? "");
    const t = sessions.get(id);
    if (t !== undefined) {
      try {
        t.proc.kill();
      } catch {}
      sessions.delete(id);
    }
    return { ok: true };
  });
  method("terminal.probe", async (body) => {
    const id = String(body?.id ?? "");
    const cursor = Number(body?.cursor ?? 0);
    const t = sessions.get(id);
    if (t === undefined)
      return { data: "", cursor: 0, alive: false };
    const data = t.buffer.slice(cursor);
    return { data, cursor: t.buffer.length, alive: true };
  });
  method("terminal.wsTicket", async (body) => {
    const id = String(body?.id ?? "");
    const ticket = `tk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    state.tickets.set(ticket, { id, at: Date.now(), loose: id === "" });
    for (const [k, v] of state.tickets) {
      if (Date.now() - v.at > 60000)
        state.tickets.delete(k);
    }
    return { ticket, supported: true };
  });
}
function registerMiscRoutes({ method }, state) {
  method("dev.log", async () => ({ ok: true }));
  method("dev.version", async () => ({ version: "0.1.0", standalone: true }));
  const floatUnsupported = async () => {
    throw httpError2(501, "独立版不支持摸鱼模式", "UNSUPPORTED");
  };
  method("float.status", async () => ({ active: false, supported: false }));
  method("float.getPrefs", async () => ({ alpha: 1, supported: false }));
  method("float.setPrefs", async () => ({ ok: true, supported: false }));
  method("float.start", floatUnsupported);
  method("float.stop", async () => ({ ok: true }));
  method("float.windows", async () => ({ windows: [] }));
  method("float.diagnostics", async () => ({ ok: true }));
  method("float.openPrivacy", async () => ({ ok: true }));
  method("float.revealHelper", async () => ({ ok: true }));
  method("float.saveReport", async () => ({ ok: true }));
  method("float.saveExitState", async () => ({ ok: true }));
  method("float.consumeExitState", async () => ({ state: null }));
  method("app.newWindow", async () => {
    throw httpError2(501, "独立版只支持单窗口", "UNSUPPORTED");
  });
  method("ssh.hosts", async () => {
    const cfg = import_node_path3.join(import_node_os.homedir(), ".ssh", "config");
    if (!import_node_fs3.existsSync(cfg))
      return { hosts: [] };
    const text = await import_promises2.readFile(cfg, "utf-8");
    const hosts = [];
    let cur = null;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (line === "" || line.startsWith("#"))
        continue;
      const m = line.match(/^Host\s+(.+)$/i);
      if (m) {
        const names = m[1].split(/\s+/).filter((n) => !n.includes("*") && !n.includes("?"));
        cur = names.length > 0 ? { name: names[0], hostName: names[0], user: null, port: null } : null;
        if (cur !== null)
          hosts.push(cur);
        continue;
      }
      if (cur === null)
        continue;
      const hm = line.match(/^HostName\s+(.+)$/i);
      const um = line.match(/^User\s+(.+)$/i);
      const pm = line.match(/^Port\s+(\d+)$/i);
      if (hm)
        cur.hostName = hm[1].trim();
      if (um)
        cur.user = um[1].trim();
      if (pm)
        cur.port = Number(pm[1]);
    }
    return { hosts };
  });
  method("lsp.warm", async () => ({ ok: true, supported: false }));
  method("lsp.definition", async () => ({ locations: [] }));
  method("code.definition", async () => ({ locations: [] }));
  method("code.tsDefinition", async () => ({ locations: [] }));
  method("code.readTsLib", async () => ({ content: "" }));
  method("code.resolvePath", async (body) => ({ path: typeof body?.path === "string" ? body.path : "" }));
  method("lint.javascript", async () => ({ diagnostics: [] }));
  method("fs.matchFiles", async (body) => {
    const root = state.root;
    const wanted = (Array.isArray(body?.files) ? body.files : []).map((f) => typeof f === "string" ? f : f?.path).filter(Boolean);
    const matches = [];
    for (const rel of wanted) {
      const abs = import_node_path3.resolve(root, rel);
      try {
        const st = await import_promises2.stat(abs);
        matches.push({ path: rel, name: import_node_path3.basename(rel), size: st.size, kind: st.isDirectory() ? "dir" : "file" });
      } catch {}
    }
    return { matches };
  });
  method("fs.upload", async (body) => {
    const root = state.root;
    const dirRel = typeof body?.dir === "string" ? body.dir : "";
    const files = Array.isArray(body?.files) ? body.files : [];
    if (files.length === 0)
      return { written: [] };
    const dirAbs = import_node_path3.resolve(root, dirRel);
    if (!import_node_fs3.existsSync(dirAbs))
      await import_promises2.mkdir(dirAbs, { recursive: true });
    const written = [];
    for (const f of files) {
      const name = typeof f?.name === "string" && f.name !== "" ? f.name : `file-${Date.now()}`;
      if (name.includes("/") || name.includes("\\") || name === "..")
        continue;
      const b64 = typeof f?.data === "string" ? f.data : "";
      const dst = import_node_path3.join(dirAbs, name);
      await import_promises2.writeFile(dst, Buffer.from(b64, "base64"));
      written.push(toPosix(import_node_path3.relative(import_node_path3.resolve(root), dst)));
    }
    return { written };
  });
}

// src/server.js
function createApp(options = {}) {
  const state = {
    root: options.root ?? process.cwd(),
    approvals: new Map,
    embeddedConfig: options.embeddedConfig ?? null,
    terminals: new Map,
    trash: new Map,
    tickets: new Map
  };
  const routes = new Map;
  const streams = new Map;
  const api = {
    method: (name, fn) => routes.set(name, fn),
    stream: (name, fn) => streams.set(name, fn),
    routes,
    streams,
    state
  };
  return { api, state };
}
function registerCoreRoutes(api, state) {
  const { method } = api;
  method("project.info", async () => ({
    root: state.root,
    name: state.root.split(/[\\/]/).pop() ?? state.root
  }));
  method("project.setRoot", async (body) => {
    const next = typeof body?.root === "string" ? body.root : "";
    if (next === "" || !import_node_fs4.existsSync(next))
      throw new Error("目录不存在：" + next);
    state.root = import_node_path4.resolve(next);
    return { root: state.root };
  });
  registerProjectRoutes(api, state);
  registerFsRoutes(api, state);
  registerMiscRoutes(api, state);
  registerTerminalRoutes(api, state);
}
function registerGitRoutes(api, state) {
  registerGitRoutes2(api, state);
}
function readModelNameFrom(state) {
  const raw = state?.embeddedConfig;
  if (typeof raw !== "string" || raw.trim() === "")
    return "default";
  try {
    const cfg = JSON.parse(raw);
    const modelId = typeof cfg.model === "string" ? cfg.model : "";
    const bare = modelId.includes("/") ? modelId.slice(modelId.indexOf("/") + 1) : modelId;
    const providers = cfg.providers !== null && typeof cfg.providers === "object" ? cfg.providers : {};
    for (const entry of Object.values(providers)) {
      const models = entry?.models;
      if (models === null || typeof models !== "object")
        continue;
      for (const [key, info] of Object.entries(models)) {
        if (key === bare || key === modelId || String(modelId).endsWith(key)) {
          if (typeof info?.name === "string" && info.name !== "")
            return info.name;
        }
      }
    }
    return bare !== "" ? bare : "default";
  } catch {
    return "default";
  }
}
function registerOpencodeRoutes(api, state, bridge) {
  const { method, stream } = api;
  registerChatRoutes(api, state, bridge);
  method("opencode.info", async () => {
    const found = bridge.findOpencodeBin();
    return {
      ready: found !== null,
      provider: "",
      model: readModelNameFrom(state)
    };
  });
  method("opencode.permission", async (body) => {
    const id = Number(body?.requestId);
    const decision = typeof body?.decision === "string" ? body.decision : "reject";
    const pending = state.approvals.get(id);
    if (pending === undefined)
      return { ok: false, error: "审批已超时或不存在" };
    clearTimeout(pending.timer);
    state.approvals.delete(id);
    pending.resolve(decision === "once" || decision === "always" ? decision : "reject");
    return { ok: true };
  });
  stream("opencode.stream", async (body, { send, close, signal }) => {
    const found = bridge.findOpencodeBin();
    if (found === null) {
      send({ type: "error", message: "未找到 AI 运行时", code: "NO_OPENCODE_BIN" });
      close();
      return;
    }
    const messages = Array.isArray(body?.messages) ? body.messages : [];
    const lastUser = [...messages].reverse().find((m) => m?.role === "user");
    const prompt = typeof lastUser?.content === "string" ? lastUser.content : "";
    if (prompt.trim() === "") {
      send({ type: "error", message: "请输入问题。", code: "EMPTY_PROMPT" });
      close();
      return;
    }
    const ctxSel = body?.context ?? {};
    const prefix = typeof ctxSel.selection === "string" && ctxSel.selection !== "" ? `参考代码（${ctxSel.selectionPath ?? ""}）：
${ctxSel.selection}

` : typeof ctxSel.content === "string" && ctxSel.content !== "" ? `当前文件（${ctxSel.path ?? ""}）：
${ctxSel.content}

` : "";
    try {
      await bridge.runOpencodePrompt({
        bin: found.bin,
        prefixArgs: found.prefixArgs,
        cwd: typeof ctxSel.root === "string" && ctxSel.root !== "" ? ctxSel.root : state.root,
        prompt: `${prefix}${prompt}`,
        signal,
        embeddedConfig: state.embeddedConfig,
        onFrame: (frame) => send(frame),
        onPermission: (req) => new Promise((resolveDecision) => {
          const requestId = req.id;
          const toolCall = req.toolCall ?? {};
          const diff = Array.isArray(toolCall.content) ? toolCall.content.filter((c) => c?.type === "diff") : [];
          send({
            type: "permission_request",
            requestId,
            tool: String(toolCall.name ?? ""),
            title: String(toolCall.title ?? ""),
            diff,
            options: Array.isArray(req.options) ? req.options.map((o) => String(o?.optionId ?? "")) : []
          });
          const timer = setTimeout(() => {
            if (state.approvals.has(requestId)) {
              state.approvals.delete(requestId);
              resolveDecision("reject");
            }
          }, 60000);
          state.approvals.set(requestId, { resolve: resolveDecision, timer });
        })
      });
    } catch (error) {
      send({ type: "error", message: `AI 请求失败：${error?.message ?? error}`, code: "OPENCODE_ERROR" });
    } finally {
      close();
    }
  });
}
function startServer({ state, routes, streams, staticDir, assets, port = 0, vendorDir }) {
  const vendorRoot = vendorDir ?? import_node_path4.join(import_node_path4.dirname(staticDir ?? "."), "vendor");
  const embedded = assets instanceof Map ? assets : null;
  const readAsset = async (rel) => {
    if (embedded !== null) {
      const key = rel.replace(/^\/+/, "").replace(/\\/g, "/");
      if (embedded.has(key)) {
        const value = embedded.get(key);
        return { data: typeof value === "string" ? Buffer.from(value) : value, key };
      }
      return null;
    }
    const file = import_node_path4.join(staticDir, rel);
    const s = await import_promises3.stat(file);
    if (!s.isFile())
      return null;
    return { data: await import_promises3.readFile(file), key: file };
  };
  const server = import_node_http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "content-type");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (path.startsWith("/gufa-code/asset/")) {
      const rest = decodeURIComponent(path.slice("/gufa-code/asset/".length));
      const slash = rest.indexOf("/");
      const prefix = slash < 0 ? rest : rest.slice(0, slash);
      const sub = slash < 0 ? "" : rest.slice(slash + 1);
      const roots = {
        monaco: import_node_path4.join(vendorRoot, "monaco", "vs"),
        xterm: import_node_path4.join(vendorRoot, "xterm")
      };
      const baseDir = roots[prefix];
      if (baseDir === undefined) {
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("unknown asset prefix: " + prefix);
        return;
      }
      const abs = import_node_path4.resolve(baseDir, sub);
      const relCheck = import_node_path4.relative(baseDir, abs);
      if (relCheck.startsWith("..") || relCheck.split(import_node_path4.sep)[0] === "..") {
        res.writeHead(403, { "content-type": "text/plain" });
        res.end("forbidden");
        return;
      }
      try {
        const info = await import_promises3.stat(abs);
        if (!info.isFile())
          throw new Error("not a file");
        const ext = abs.split(".").pop()?.toLowerCase() ?? "";
        const types = {
          js: "text/javascript; charset=utf-8",
          mjs: "text/javascript; charset=utf-8",
          css: "text/css; charset=utf-8",
          json: "application/json; charset=utf-8",
          map: "application/json; charset=utf-8",
          html: "text/html; charset=utf-8",
          svg: "image/svg+xml",
          png: "image/png",
          ttf: "font/ttf",
          woff: "font/woff",
          woff2: "font/woff2"
        };
        res.writeHead(200, {
          "content-type": types[ext] ?? "application/octet-stream",
          "content-length": String(info.size),
          "cache-control": "public, max-age=3600"
        });
        res.end(await import_promises3.readFile(abs));
      } catch {
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("asset not found: " + rest);
      }
      return;
    }
    if (path === "/gufa-code/terminal-stream") {
      const url2 = new URL(req.url ?? "/", "http://local");
      const ticket = url2.searchParams.get("ticket") ?? "";
      const id = url2.searchParams.get("id") ?? "";
      const since = Number(url2.searchParams.get("since") ?? "0");
      const rec = state.tickets?.get(ticket);
      if (rec === undefined || rec.id !== "" && rec.id !== id) {
        res.writeHead(403, { "content-type": "text/plain" });
        res.end("invalid ticket");
        return;
      }
      const term = state.terminals?.get(id);
      if (term === undefined) {
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("terminal not found");
        return;
      }
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no"
      });
      let closed = false;
      const emit = (obj) => {
        if (closed)
          return;
        try {
          res.write(`data: ${JSON.stringify(obj)}

`);
        } catch {
          closed = true;
        }
      };
      emit({ type: "ready" });
      let cursor = Number.isFinite(since) && since > 0 ? since : 0;
      if (term.buffer.length > cursor) {
        emit({ type: "output", data: term.buffer.slice(cursor), offset: cursor, replay: true });
        cursor = term.buffer.length;
      }
      term.subscribers ??= new Set;
      const push = (chunk) => {
        if (closed)
          return;
        const offset = cursor;
        cursor += chunk.length;
        emit({ type: "output", data: chunk, offset });
      };
      term.subscribers.add(push);
      const beat = setInterval(() => {
        if (closed)
          return;
        try {
          res.write(`: ping

`);
        } catch {
          closed = true;
        }
      }, 15000);
      const cleanup = () => {
        if (closed)
          return;
        closed = true;
        clearInterval(beat);
        term.subscribers?.delete(push);
        try {
          res.end();
        } catch {}
      };
      req.on("close", cleanup);
      req.on("aborted", cleanup);
      return;
    }
    if (path.startsWith("/api/")) {
      const name = path.slice(5);
      let body = {};
      if (req.method === "POST") {
        let raw = "";
        for await (const chunk of req)
          raw += chunk;
        try {
          body = raw === "" ? {} : JSON.parse(raw);
        } catch {
          body = {};
        }
      }
      const streamFn = streams.get(name);
      if (streamFn !== undefined) {
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          connection: "keep-alive"
        });
        let closed = false;
        const send = (frame) => {
          if (closed)
            return;
          try {
            res.write(`data: ${JSON.stringify(frame)}

`);
          } catch {
            closed = true;
          }
        };
        const close = () => {
          if (closed)
            return;
          closed = true;
          try {
            res.end();
          } catch {}
        };
        req.on("close", close);
        try {
          await streamFn(body, { send, close, signal: undefined });
        } catch {
          close();
        }
        return;
      }
      const fn = routes.get(name);
      if (fn === undefined) {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: name } }));
        return;
      }
      try {
        const value = await fn(body);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, value }));
      } catch (error) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          ok: false,
          error: {
            code: typeof error?.code === "string" && error.code !== "" ? error.code : "ERROR",
            message: String(error?.message ?? error)
          }
        }));
      }
      return;
    }
    const rel = path === "/" ? "index.html" : path.replace(/^\/+/, "");
    try {
      const asset = await readAsset(rel);
      if (asset === null)
        throw new Error("not found");
      const ext = asset.key.split(".").pop()?.toLowerCase();
      const types = {
        html: "text/html; charset=utf-8",
        js: "text/javascript; charset=utf-8",
        css: "text/css; charset=utf-8",
        json: "application/json; charset=utf-8",
        svg: "image/svg+xml",
        png: "image/png",
        jpg: "image/jpeg",
        woff2: "font/woff2",
        ttf: "font/ttf"
      };
      res.writeHead(200, { "content-type": types[ext] ?? "application/octet-stream" });
      res.end(asset.data);
    } catch {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("404");
    }
  });
  return new Promise((resolvePromise, rejectPromise) => {
    const requested = port;
    let attempts = 0;
    const maxAttempts = 20;
    const tryListen = (p) => {
      const onError = (err) => {
        if (err?.code === "EADDRINUSE" && attempts < maxAttempts) {
          attempts += 1;
          server.removeListener("error", onError);
          tryListen(requested === 0 ? 0 : p + 1);
          return;
        }
        rejectPromise(err);
      };
      server.once("error", onError);
      server.listen(p, "127.0.0.1", () => {
        server.removeListener("error", onError);
        resolvePromise({ server, port: server.address().port });
      });
    };
    tryListen(requested);
  });
}
