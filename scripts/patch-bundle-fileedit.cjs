#!/usr/bin/env node
/**
 * 给 helpers.cjs 打 AI 改文件闭环补丁（无 bun 环境的增量方案）。
 * 幂等：检测已打过就跳过。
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

/* 1) mapSessionUpdate 的 tool_call_update 保留 diff/locations */
edit(
  `      return { type: "ToolCallCompleted", sessionId, callId, name, status };`,
  `      const content = Array.isArray(update.content) ? update.content : [];
      const diffs = content.filter((c) => c !== null && typeof c === "object" && c.type === "diff").map((d) => ({
        path: String(d.path ?? ""),
        oldText: typeof d.oldText === "string" ? d.oldText : "",
        newText: typeof d.newText === "string" ? d.newText : "",
      }));
      const locations = Array.isArray(update.locations) ? update.locations.map((l) => ({ path: String(l?.path ?? "") })).filter((l) => l.path !== "") : [];
      const kind = String(update.kind ?? "");
      return { type: "ToolCallCompleted", sessionId, callId, name, status, kind, diffs, locations };`,
  'ToolCallCompleted 保留 diff')

/* 2) updateToFrames 加 toolNames 参数 */
edit(
  `function updateToFrames(update) {`,
  `function updateToFrames(update, toolNames = null) {`,
  'updateToFrames 参数')

/* 3) updateToFrames 加 ToolCall 分支 */
edit(
  `    case "TextDelta":
      return event.text === "" ? [] : [{ type: "delta", text: event.text }];
    case "ThoughtDelta":
      return [{ type: "thinking" }];
    case "Ignored":`,
  `    case "TextDelta":
      return event.text === "" ? [] : [{ type: "delta", text: event.text }];
    case "ThoughtDelta":
      return [{ type: "thinking" }];
    case "ToolCallStarted":
      if (toolNames !== null) toolNames.set(event.callId, event.name);
      return [{ type: "tool_status", callId: event.callId, name: event.name, status: "running" }];
    case "ToolCallCompleted": {
      const resolvedName = event.name !== "" ? event.name : (toolNames !== null ? (toolNames.get(event.callId) ?? "") : "");
      const frames = [{ type: "tool_status", callId: event.callId, name: resolvedName, status: event.status }];
      if (event.status === "completed" && Array.isArray(event.diffs) && event.diffs.length > 0) {
        for (const d of event.diffs) {
          frames.push({ type: "file_edit", path: d.path, oldText: d.oldText, newText: d.newText, tool: resolvedName });
        }
      }
      return frames;
    }
    case "Ignored":`,
  'updateToFrames 发 file_edit')

/* 4) bridge 里创建 toolNames 并传入 */
edit(
  `  const emitUpdate = (update) => {
    for (const frame of updateToFrames(update)) send(frame)
  }`,
  `  const toolNames = new Map()
  const emitUpdate = (update) => {
    for (const frame of updateToFrames(update, toolNames)) send(frame)
  }`,
  'bridge 传 toolNames')

fs.writeFileSync(p, s, 'utf8')
console.log(`\n本次改动 ${n} 处`)
