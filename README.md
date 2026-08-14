# dsh-file-upload

> `/file` 命令插件：从设备选择文件上传到 DSH 会话（设备 tmp 目录），AI 可通过 `session_files` 工具列出 / 读取会话文件。

适用于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web GUI。输入 `/file` 打开系统文件选择器，把设备上的任意文件上传到运行 DSH 的机器上，并在会话中记住文件路径 —— 之后在对话中说「阅读文档」，AI 就能定位并读取那个文件。

## ✨ 功能

- **`/file` 命令**：输入框输入 `/file` 回车 → 弹窗「从设备选择文件…」→ 触发系统文件选择器（获取设备权限）
- **任意类型**：文本、图片、PDF、压缩包等均可上传（默认上限 50MB）
- **落盘 + 记忆位置**：文件保存到设备 tmp（`/tmp/dsh-file-uploads/<会话ID>/<文件名>`），同目录 `manifest.json` 持久化文件名、路径、大小、上传时间
- **可见反馈**：上传成功后输入框上方显示居中状态卡片「✓ 已上传：文件名（大小）」
- **可删除**：状态卡片带「✕」按钮，一键删除文件（磁盘 + manifest）
- **AI 可读**：注册 `session_files` 工具，AI 可列出（`action=list`）/ 读取（`action=read`）当前会话已上传的文件

## 📦 安装

### 前置

- 已安装 [pnpm](https://pnpm.io/installation)
- 目标 profile（如 `web`）已初始化

### 从源码构建并安装

```sh
# 1. 克隆或下载本仓库
git clone https://github.com/xuanlanwuta/dsh-file-upload.git
cd dsh-file-upload

# 2. 构建（生成 lib/index.js + lib/client.js）
npm run build   # 或: node build.mjs

# 3. 安装到 profile（会在 profile 的 node_modules 建立 link 依赖并加入 bundles）
dsh plugin --profile web add .
```

### 直接使用构建产物（可选）

仓库已包含预构建的 `lib/`，也可以跳过 `npm run build` 直接安装。

### 从 GitHub 安装（构建脚本门禁）

```sh
dsh plugin --profile web add github:xuanlanwuta/dsh-file-upload
```

pnpm ≥10 默认拦截 git 依赖的构建脚本，若安装失败，把 pnpm 打印的包名加入 profile 的 `pnpm-workspace.yaml`：

```yaml
allowBuilds:
  dsh-file-upload: true
```

然后重跑 `add`。注意：GitHub 分发获取的是源码，必须执行构建脚本；只信任你审查过的仓库。

## 🚀 使用

1. **上传**：对话输入框输入 `/file` 回车 → 点击「从设备选择文件…」→ 选择任意文件（≤ 50MB）
2. **确认**：上传成功后输入框上方出现状态卡片「✓ 已上传：文件名（大小）」
3. **删除**：点状态卡片右侧的「✕」删除该文件
4. **让 AI 处理**：对 AI 说「阅读文档」或「看看我上传的文件」，AI 会调用 `session_files` 工具列出并读取会话文件

## 🔧 配置

当前无配置项。默认上传上限 50MB、根目录 `/tmp/dsh-file-uploads`（可修改 `src/index.js` 中的 `MAX_BYTES` / `ROOT` 后重新构建）。

## 📁 项目结构

```
dsh-file-upload/
├── package.json          # bundle 清单（dsh.bundle + dsh.client）
├── cordis.patch.yml      # 配置层 patch：插入插件行
├── build.mjs             # 构建脚本（生成 lib/ 双端产物）
├── src/
│   ├── index.js          # Host 端：/file 命令、/dsh-file-upload 路由（POST 上传 / DELETE 删除）、session_files 工具
│   └── client/index.js   # Client 端：/file 装饰交互、上传状态卡片（含删除按钮）
└── lib/                  # 构建产物（已提交，可直接安装）
    ├── index.js          # Host 半区（零外部运行时 import）
    └── client.js         # Client bundle（window.__ModuleLoader__.load 协议）
```

## ⚙️ 工作原理

| 端 | 职责 |
|---|---|
| Host | `commands.register` 注册 `/file`；`webServer.register` 提供 `/dsh-file-upload`（POST 上传 → `base64 -d` 落盘 + manifest；DELETE 删除 → `rm` + manifest 更新）；`tools.register` 注册 `session_files` 工具 |
| Client | `commandUi.decorate` 装饰 `/file` 打开文件选择器；`fetch` 上传/删除；`conversation.input.dock` 渲染状态卡片 |

- 文件内容以 base64 经同源 HTTP 传输，Host 用 shell 解码写入设备 tmp
- 文件路径按会话隔离：`/tmp/dsh-file-uploads/<sessionId>/`
- `session_files` 工具从当前 agent 的会话取 manifest，按文件名读取

## 🔁 更新与重启

- **Host 端代码变更**需重启 DSH（`launchctl kickstart -k gui/$(id -u)/com.deepseek-harness.web`）后生效
- **Client 端代码变更**：重新 `npm run build` 后刷新浏览器页面即可（client bundle 按 rev 重新拉取）
- 开发时可运行 `npm run watch`（`node build.mjs --watch`）监听 src 自动重建

## 📄 License

MIT
