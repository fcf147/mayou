# 古法编程 · opencode 独立版

把 [dsh-gufa-code](https://github.com/liujiangnanchenjbguo/dsh-gufa-code) 的 IDE 前端
（Monaco 编辑器 / 文件树 / Git / 搜索 / SSH / 终端）与 opencode 后端打包成**可独立运行的程序**，
不依赖 DeepSeek Harness。

> 上游 MIT，版权归 Jeff nan。本项目只做封装与增量。

## 运行方式

### 单一可执行文件（推荐）

前端资源（HTML + React 19 + client.js）**全部内嵌**进 exe，不需要外部 `web/` 目录。

```sh
./scripts/build.sh
# 产物：dist/codebuddy.exe（约 114MB）
```

运行：双击 `dist/codebuddy.exe`，自动打开系统浏览器；或带参数：

```
--port <port>      HTTP 端口，默认 8123
--root <dir>       工作区目录，默认当前目录
--headless         只起服务，不自动开浏览器
```

实测：把 exe 单独复制到一个空目录（没有 `web/`、没有配置），仍能正确提供完整 IDE
（`client.js` 820KB、React bundle 1MB 都从 exe 内嵌资源读取）。

**关于 opencode CLI**：exe 通过 exe 旁的 `.codebuddy-opencode.json`（约 60 字节）定位 CLI：

```json
{ "bin": "bash", "prefixArgs": ["<opencode CLI 绝对路径>"] }
```

当前机器上指向本仓库的 bun 源码 wrapper，因此完整对话可用（实测 thinking → delta → done）。

> ⚠️ **跨机器分发的边界**：exe 自带 IDE 前端，但不自带 opencode CLI / 模型运行时。
> 在另一台机器上运行，需要先装好 opencode CLI 并在上面的配置里指向它；
> 直接编译 opencode CLI 单独失败（它依赖 `virtual:opencode-app-assets` 构建插件）。
> 要做到“拷到任何机器双击即用”，还需要把 opencode 运行时一起打包——尚未完成。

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

端到端实测（单一 exe，从空目录运行）：

```
POST /api/opencode.stream
data: {"type":"thinking"}
data: {"type":"delta","text":"你好呀"}
data: {"type":"done"}
```

浏览器实测：从空目录启动的 exe，`http://127.0.0.1:8133/` 渲染出完整 IDE
（`ready:true`，root 内容 20633 字符），标题栏显示 `opencode`，
右侧 AI 栏显示 `未连接到 DSH 会话，暂用内置轻量对话` 并正确接入 opencode。
