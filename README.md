# 码友 · Mayou

一个自带 AI 助手的代码编辑器。把 [opencode](https://opencode.ai) 的 AI 能力与
Monaco 编辑器、文件树、Git、终端、SSH 打包成一个**双击即用的桌面程序**，
不依赖任何外部运行时。

> 界面源自 [dsh-gufa-code](https://github.com/liujiangnanchenjbguo/dsh-gufa-code)（MIT，版权归原作者）。
> 本项目在此之上做了独立化改造：自带后端、去插件依赖、重做输入区与设置页。

## 快速开始

```
1. 解压到短路径（例如 D:\Mayou）
2. 双击 Mayou.exe
3. 左上角「选择工作区」→ 选一个代码目录
4. 开始用
```

**不需要**安装 Node.js、bun、Python 或任何运行时。

> ⚠️ **路径必须短**：完整路径超过约 60 个字符时，Chromium 会直接崩溃且不产生日志。
> 推荐 `D:\Mayou`，不要放在深层目录或很长的中文路径下。

## 功能

| 模块 | 说明 |
|---|---|
| 编辑器 | Monaco（VS Code 同款内核），多标签、语法高亮、格式化、跳转定义 |
| AI 助手 | 右侧面板，流式输出，多轮对话；工具调用有富界面审批；AI 可自主改文件并展示改动前后 diff 供审查 |
| 文件树 | 浏览、新建、重命名、删除、搜索、右键加入对话 |
| 搜索 | 全工作区文本搜索与替换 |
| Git | 状态、暂存、提交、分支、差异查看 |
| 终端 | 内置 xterm，真实 shell |
| SSH | 内置 ssh2 客户端，密码/密钥登录，SFTP 文件管理 |
| 设置 | 9 个分组，改动即时生效并持久化 |
| MCP | 支持本地命令/远程 HTTP 两类 MCP 服务器，注入 opencode |
| 扩展 | 本地/在线插件安装，VM 沙箱执行，可注册命令/主题/面板 |
| 远程开发 | SSH + SFTP 远程工作区：连接主机、浏览远端目录、读写文件 |

### 快捷操作

- 文件树里右键文件 →「添加到对话」
- 编辑器里选中文本 → 右键 →「添加到对话」
- 对话输入框左下「+」→「添加上下文」→ 搜索文件名，插入 `@路径`

## AI 通道配置

首次启动默认使用 **opencode 免费通道**，无需注册即可对话（有频率限制）。

要接自己的通道：**设置 → AI**，支持 15 个预设服务商（OpenAI / Anthropic / DeepSeek /
Google / Moonshot / 智谱 / MiniMax 等），也可以添加完全自定义的 OpenAI 兼容通道。

上下文用量按**服务商真实返回的 token 数**显示，上限取自该通道该模型的
`context_length`；同模型不同通道上限不同，各自独立。

## 快捷键

默认绑定可在 **设置 → 快捷键** 里点击重新录入（聚焦后直接按组合键）。

| 功能 | 默认 |
|---|---|
| 发送消息 | `Enter` |
| 新建对话 | `Ctrl+N` |
| 命令面板 | `F1` |
| 快速打开文件 | `Ctrl+P` |
| 格式化文档 | `Ctrl+Shift+F` |

## 开发与构建

### 环境要求

- Node.js 20+
- [bun](https://bun.sh)（打包主进程用）
- Python 3 + Pillow（只在重新生成图标时需要）

### 构建步骤

```sh
# 1. 准备 opencode 后端（产出 dist/opencode.exe）
./scripts/build.sh

# 2. 生成图标（可选，仓库里已有 build/icon.ico）
python scripts/make-icon.py

# 3. 组装桌面版（产出 build-out/Mayou/）
./scripts/build-desktop.sh
```

把 `build-out/Mayou/` 整个目录挪到短路径即可运行。

### 三条不可违反的约束

这三条都是实测踩出来的，违反任意一条都会「双击完全没反应」：

1. **不要用 electron-builder 改写 exe。**
   `rcedit` / `@electron/fuses` 处理过的 exe 在这台机器上直接崩溃，
   退出码 `0x80000003`，且不写任何日志。
2. **用 `resources/app` 目录模式，不要用 asar。**
   asar 内的应用同样会崩。
3. **发布路径不超过约 60 字符。**

因为不能改写 exe，`Mayou.exe` 本体显示的是 Electron 默认图标。
桌面快捷方式「码友」已指向正确的图标文件，从快捷方式启动即可。

### 目录结构

```
app/          Electron 主进程（main.cjs / preload.cjs / helpers.cjs）
src/          后端（HTTP + SSE 服务、路由、opencode 桥接、SSH、文件/Git 操作）
web/          前端（index.html 主题与样式 + client.js 全部组件）
vendor/       Monaco 与 xterm 静态资源
build/        图标产物
dist/         opencode 后端可执行文件（由 build.sh 生成）
scripts/      构建、打包、审计脚本
  build.sh              编译 opencode 运行时
  build-desktop.sh      组装桌面版目录
  make-sfx.mjs          打自解压安装包
  setup.ps1             安装/卸载核心逻辑（随包分发）
  安装.bat / 卸载.bat   用户双击的入口（随包分发）
  release.sh            一条命令出包
  audit-*.mjs           接口/运行时/设置自检
```

### 自检脚本

```sh
node scripts/audit-api.mjs       # 前后端接口一一对应检查
node scripts/audit-live.mjs <端口> <工作区>   # 运行时接口实测
node scripts/audit-settings.mjs  # 设置项是否真的生效
```

## 日志与排障

程序日志：`%LOCALAPPDATA%\Mayou\boot.log`

启动无反应时先看这个文件；如果文件不存在，说明进程在创建窗口前就崩溃了，
通常是发布路径过长或 exe 被改写。

## 已知限制

- 只支持 Windows x64
- 单窗口，不支持多开窗口
- GBK 编码文件可以打开，但保存会被拦截（避免损坏内容），需用外部编辑器改写
- 暂不支持技能（skills）；MCP 与扩展已在设置页支持

## 许可

本项目代码基于 MIT 协议发布，详见 [LICENSE](LICENSE)。
界面部分源自 dsh-gufa-code，版权归原作者；Electron、Monaco、xterm 各自遵循其原许可。
