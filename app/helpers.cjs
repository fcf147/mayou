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
var import_promises = require("node:fs/promises");
var import_node_fs2 = require("node:fs");
var import_node_path2 = require("node:path");
var import_node_child_process2 = require("node:child_process");
function createApp(options = {}) {
  const state = {
    root: options.root ?? process.cwd(),
    approvals: new Map,
    embeddedConfig: options.embeddedConfig ?? null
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
function safeJoin(root, target) {
  const abs = import_node_path2.resolve(root, target);
  const rel = import_node_path2.relative(root, abs);
  if (rel.startsWith("..") || rel !== "" && rel.split(import_node_path2.sep)[0] === "..") {
    throw new Error("路径越界：" + target);
  }
  return abs;
}
function registerCoreRoutes({ method }, state) {
  method("project.info", async () => ({
    root: state.root,
    name: state.root.split(/[\\/]/).pop() ?? state.root
  }));
  method("project.setRoot", async (body) => {
    const next = typeof body?.root === "string" ? body.root : "";
    if (next === "" || !import_node_fs2.existsSync(next))
      throw new Error("目录不存在：" + next);
    state.root = import_node_path2.resolve(next);
    return { root: state.root };
  });
  method("fs.readdir", async (body) => {
    const rel = typeof body?.path === "string" ? body.path : ".";
    const abs = safeJoin(state.root, rel);
    const entries = await import_promises.readdir(abs, { withFileTypes: true });
    return entries.filter((e) => e.name !== "node_modules" && e.name !== ".git").map((e) => ({ name: e.name, dir: e.isDirectory() })).sort((a, b) => a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1);
  });
  method("fs.readFile", async (body) => {
    const rel = typeof body?.path === "string" ? body.path : "";
    const abs = safeJoin(state.root, rel);
    const content = await import_promises.readFile(abs, "utf-8");
    return { path: rel, content };
  });
  method("fs.writeFile", async (body) => {
    const rel = typeof body?.path === "string" ? body.path : "";
    const content = typeof body?.content === "string" ? body.content : "";
    const abs = safeJoin(state.root, rel);
    await import_promises.mkdir(import_node_path2.dirname(abs), { recursive: true });
    await import_promises.writeFile(abs, content, "utf-8");
    return { path: rel, bytes: Buffer.byteLength(content) };
  });
}
function run(cmd, args, cwd) {
  return new Promise((resolvePromise) => {
    const child = import_node_child_process2.spawn(cmd, args, { cwd, windowsHide: true });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => {
      out += d;
    });
    child.stderr.on("data", (d) => {
      err += d;
    });
    child.on("error", () => resolvePromise({ code: -1, out: "", err: "spawn failed" }));
    child.on("close", (code) => resolvePromise({ code, out, err }));
  });
}
function registerGitRoutes({ method }, state) {
  method("git.status", async () => {
    const r = await run("git", ["status", "--porcelain=v1"], state.root);
    if (r.code !== 0)
      return { isGit: false, files: [] };
    const files = r.out.split(`
`).filter(Boolean).map((line) => ({
      status: line.slice(0, 2).trim(),
      path: line.slice(3)
    }));
    return { isGit: true, files };
  });
  method("git.diff", async (body) => {
    const p = typeof body?.path === "string" ? body.path : "";
    const args = ["diff", "--no-color"];
    if (p !== "")
      args.push("--", p);
    const r = await run("git", args, state.root);
    return { diff: r.out };
  });
}
function registerOpencodeRoutes({ method, stream }, state, bridge) {
  method("opencode.info", async () => {
    const found = bridge.findOpencodeBin();
    return { ready: found !== null, bin: found === null ? null : found.bin };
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
      send({ type: "error", message: "未找到 opencode CLI", code: "NO_OPENCODE_BIN" });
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
      send({ type: "error", message: `opencode 失败：${error?.message ?? error}`, code: "OPENCODE_ERROR" });
    } finally {
      close();
    }
  });
}
function startServer({ state, routes, streams, staticDir, assets, port = 0 }) {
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
    const file = import_node_path2.join(staticDir, rel);
    const s = await import_promises.stat(file);
    if (!s.isFile())
      return null;
    return { data: await import_promises.readFile(file), key: file };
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
        res.end(JSON.stringify({ ok: false, error: { code: "ERROR", message: String(error?.message ?? error) } }));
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
