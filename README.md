# 古法编程 · opencode 独立版

把 [dsh-gufa-code](https://github.com/liujiangnanchenjbguo/dsh-gufa-code) 的 IDE 前端
（Monaco 编辑器 / 文件树 / Git / 搜索 / SSH / 终端）与 opencode 后端打包成**可独立运行的程序**，
不依赖 DeepSeek Harness。

> 上游 MIT，版权归 Jeff nan。本项目只做封装与增量。

## 正式发布包：单一 exe 原生桌面版 ⭐

```sh
./scripts/build-desktop.sh
```

产物：**`dist-desktop/CodeBuddy-IDE-0.1.0-portable.exe`（约 175MB，单个文件）**

- **双击即开原生 Electron 窗口**（不是浏览器）
- 自解压到临时目录运行，**不安装、不写注册表、不进开始菜单**
- 前端 + 主进程代码在 `app.asar` 内，`opencode.exe` 作为内嵌资源
- 零外部依赖：不需要 bun、不需要源码、不需要配置文件

打包工具：electron-builder 的 `portable`（NSIS）target。
首次构建需联网下载工具链（走 npmmirror 镜像，规避 GitHub 被墙），之后可离线重建。

> ⚠️ 原生窗口的实际启动需要你在**普通桌面环境**双击验证。DSH 沙箱会注入
> `ELECTRON_RUN_AS_NODE=1` 并拦截 GUI 进程，我无法在这里替你确认窗口画面；
> 但主进程 bundle、asar 内容、opencode 内嵌资源都已逐一校验通过。

## 浏览器验证版（开发/调试用）

之前的两-exe 浏览器版仍保留，用于快速验证：

```sh
./scripts/build.sh
# dist/codebuddy.exe（114MB）+ dist/opencode.exe（239MB），双击开系统浏览器
```

产物：

| 文件 | 大小 | 作用 |
|---|---|---|
| `dist/codebuddy.exe` | ~114MB | IDE 前端（HTML/React/client.js 全内嵌）+ 本地服务 + 模型配置 |
| `dist/opencode.exe` | ~239MB | opencode ACP 运行时 |

**把这两个 exe 放在一起，拷到任何 Windows x64 机器，双击 `codebuddy.exe` 即可**，
不需要 bun、不需要源码、不需要配置文件。

实测：从只含这两个 exe 的空目录启动，`opencode.info` 自动探测到旁边的
`opencode.exe`，完整对话返回 `thinking → delta("你好呀") → done`。

参数：

```
--port <port>      HTTP 端口，默认 8123
--root <dir>       工作区目录，默认当前目录
--headless         只起服务，不自动开浏览器
```

**模型配置**在构建时内嵌（从本机 `~/.config/opencode/opencode.json` 读取，
当前为 Kilo AI 免费池）。换模型需重新构建，或在 exe 旁放 `.codebuddy-opencode.json`
指定 CLI 路径。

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

端到端实测（两个 exe 从空目录运行、零配置）：

```
POST /api/opencode.stream
data: {"type":"thinking"}
data: {"type":"delta","text":"你好呀"}
data: {"type":"done"}
```

浏览器实测：从空目录启动的 exe，`http://127.0.0.1:8136/` 渲染出完整 IDE，
标题栏显示 `opencode`，右侧 AI 栏显示
`未连接到 DSH 会话，暂用内置轻量对话` 并正确接入 opencode。
