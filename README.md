# 古法编程 · opencode 独立版

把 [dsh-gufa-code](https://github.com/liujiangnanchenjbguo/dsh-gufa-code) 的 IDE 前端
（Monaco 编辑器 / 文件树 / Git / 搜索 / SSH / 终端）与 opencode 后端打包成**可独立运行的程序**，
不依赖 DeepSeek Harness。

> 上游 MIT，版权归 Jeff nan。本项目只做封装与增量。

## 运行方式

### 单一可执行文件（浏览器版）

```sh
# 编译
bun run scripts/build-react.mjs
bun build src/index.js --compile --outfile dist/codebuddy.exe
cp web dist/web
cp .codebuddy-opencode.json dist/

# 运行：双击 dist/codebuddy.exe，自动打开浏览器
```

产物：`dist/codebuddy.exe`（约 115MB）+ `dist/web/` + `dist/.codebuddy-opencode.json`。

参数：

```
--port <port>      HTTP 端口，默认 8123
--root <dir>       工作区目录，默认当前目录
--headless         只起服务，不自动开浏览器
```

### 原生窗口版（Electron）

需要在**普通终端**（非 DSH 沙箱内）运行：

```sh
./start-electron.sh --root <工作区>
```

窗口里直接加载 IDE，不经过外部浏览器。

> 注意：DSH 沙箱会设置 `ELECTRON_RUN_AS_NODE=1`，启动脚本已 `unset`。
> 若在沙箱内启动会失败，属环境限制，不是代码问题。

## 架构

```
┌─────────────────────────────────────────────┐
│  Electron 窗口 / 系统浏览器                  │
│  ┌───────────────────────────────────────┐  │
│  │ web/index.html                        │  │
│  │  ├─ vendor/react-bundle.js  (React19) │  │
│  │  └─ client.js  (dsh-gufa-code 前端)   │  │
│  └───────────────────────────────────────┘  │
└──────────────────┬──────────────────────────┘
                   │ HTTP /api/*
┌──────────────────▼──────────────────────────┐
│  src/server.js  本地 API                    │
│   project / fs / git / opencode             │
└──────────────────┬──────────────────────────┘
                   │ JSON-RPC over stdio (ACP)
┌──────────────────▼──────────────────────────┐
│  opencode 子进程                            │
└─────────────────────────────────────────────┘
```

### 最小宿主

`client.js` 原本是 DSH 插件，需要 Cordis ctx。`web/index.html` 提供一个最小兼容宿主：

- 只实现 `locale` / `slots` / `layout` / `uiWorkspace`
- 其余服务返回 `undefined`，client.js 内部有防御检查，自行降级
- 右侧 AI 栏因为没有 DSH 会话，自动回落到内置对话，走 `opencode.stream`

### 单一 exe 的沙箱适配

编译后的 exe 在受限环境里不能写系统 Temp，而 opencode 启动时要写日志/状态。
`opencode-bridge.js` 会把子进程的 HOME 指到工作区内的 `.codebuddy-home`，
并通过 `OPENCODE_CONFIG` 显式传入模型配置，规避 HOME/XDG 推导差异。

## 配置

### CLI

`.codebuddy-opencode.json`（放在 exe 旁或用户目录）：

```json
{
  "bin": "bash",
  "prefixArgs": ["<opencode CLI wrapper 绝对路径>"]
}
```

也可用 `OPENCODE_BIN` 环境变量。

### 模型

opencode 的 `~/.config/opencode/opencode.json`。推荐 Kilo AI 免费池（无需凭据）：

```json
{
  "model": "kilo/kilo-auto/free",
  "small_model": "kilo/kilo-auto/free",
  "providers": {
    "kilo": {
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": { "baseURL": "https://api.kilo.ai/api/gateway" },
      "models": { "kilo-auto/free": { "name": "Kilo Auto Free" } }
    }
  }
}
```

> Kilo 免费池的 prompt 可能被上游记录，只适合非敏感任务。

## 验证

```sh
node scripts/test-standalone-host.mjs    # client.js 裸宿主可挂载：14/14
node scripts/verify-electron-boot.mjs    # 服务端与静态资源：8/8
```

端到端实测（编译后 exe）：

```
POST /api/opencode.stream
data: {"type":"thinking"}
data: {"type":"delta","text":"你好呀"}
data: {"type":"done"}
```

浏览器实测：`http://127.0.0.1:8123/` 渲染出完整 IDE，标题栏显示 `opencode`，
右侧 AI 栏显示 `未连接到 DSH 会话，暂用内置轻量对话` 并正确接入 opencode。
