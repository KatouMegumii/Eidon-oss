# Eidon

[English](README.md)（以英文版为准）· [项目介绍](https://katoumegumii.github.io/Eidon-oss/)

Eidon 是一个本地优先的桌面数据工作台。导入文件或查询数据库，每次导入都变成一个不可变的数据集版本，
再把表格、图表和文字排到页面上。可选的 AI 助手通过一组固定的工具查看数据、编辑页面，改动之前会先问你。

所有东西都留在你的电脑上：元数据在 SQLite，数据在 Parquet，查询由 DuckDB 执行，密钥加密保存，
主密钥放在操作系统的凭据库里。

![Eidon：助手读数据作答，并改旁边的页面](docs/screenshots/chat-and-page.png)

| 数据集预览与字段画像 | 页面编辑器 | 设置：账户、模型与数据连接 |
| --- | --- | --- |
| ![数据集预览](docs/screenshots/dataset.png) | ![页面编辑器](docs/screenshots/page-editor.png) | ![设置](docs/screenshots/models.png) |

## 功能

- **导入**：CSV、Excel、JSON 文件，粘贴的表格，对 PostgreSQL、MySQL、SQLite 或任意返回行数据的
  MCP 服务做只读查询，以及 HTTP API 返回的 JSON（支持分页）。
- **存好的连接**：在设置里加一次 PostgreSQL、MySQL、SQLite、MCP 或 HTTP API 连接。「新建数据集」菜单按导入方式列——
  SQL（数据库、MCP）与 HTTP（API），具体连接在向导里选。HTTP API 可以用 Token、自定义请求头、
  Basic、OAuth 认证，或在登录窗口里登一次，这份会话只放在内存里。连接与模型端点显示服务的图标，也可以自己选。
- **版本化的数据集**：每次导入或刷新都新建一个版本，旧版本不会被改。
- **复合数据集**：可视化地关联、筛选其它数据集，或对它们写只读 SQL。
- **页面**：在自由画布或网格上排图表（条形、折线、面积、饼图、表格）、文字与图片，支持撤销、图层与对齐。
- **助手**：可用任意 Anthropic 兼容或 OpenAI 兼容的端点，包括 Ollama、LM Studio、vLLM 这类本地服务。
  从只读到自动共四档权限。
- **工作区就是一个文件夹**：项目、页面、会话与数据集都是一个文件夹下的普通文件，可以整个备份或搬走。

## 安装

在 [Releases](https://github.com/KatouMegumii/Eidon-oss/releases) 页面下载你平台的安装包。

安装包没有用付费的开发者证书签名，第一次打开时系统会拦一下：

- **macOS**：先打开一次应用，然后到 **系统设置 → 隐私与安全性**，在关于 Eidon 的提示旁点 **仍要打开**，
  再在弹出的对话框里确认。
- **Windows**：SmartScreen 显示「Windows 已保护你的电脑」时，点 **更多信息**，再点 **仍要运行**。

Linux 请从源码构建（见下）。

## 从源码构建

需要：

- Node.js 22 与 pnpm 11（`corepack enable`）
- Rust stable
- Tauri 2 的平台依赖：macOS 装 Xcode Command Line Tools；Windows 装 Microsoft C++ Build Tools 与 WebView2；
  Linux 装 WebKitGTK 与常用构建包。详见 [Tauri 的前置条件](https://tauri.app/start/prerequisites/)。

```bash
git clone https://github.com/KatouMegumii/Eidon-oss.git
cd Eidon-oss
pnpm install
pnpm tauri dev      # 运行桌面应用（热重载）
pnpm tauri build    # 打安装包，产物在 src-tauri/target/release/bundle/
```

第一次 Rust 构建会从源码编译 DuckDB，需要一段时间。`pnpm dev` 只在浏览器里跑前端，那里调不了后端。

### macOS：开发时避免反复弹钥匙串授权

开发版是 ad-hoc 签名，每编译一次身份就变，macOS 会再次询问能否读取保存主密钥的钥匙串条目。
想改用一个固定的本机身份签名，跑一次：

```bash
./scripts/dev-signing-setup.sh
```

它会在登录钥匙串里建一张名为「Eidon Local Dev」的自签名代码签名证书。证书不离开这台电脑，
也不能用来发布。要删掉它，在「钥匙串访问 → 登录 → 我的证书」里删除即可。

## 配一个模型

助手需要一个模型端点：

1. 打开设置：点侧栏底部你的名字，再点 **设置**。
2. 在 **模型** 一块点 **+**（添加端点）。
3. 选一个服务（OpenAI、DeepSeek、OpenRouter、**本地 Ollama**）或一种协议：**Anthropic** 或 **OpenAI 兼容**。
   选服务会替你填好 Base URL。
4. 填 **名称**、空着的 **Base URL**，服务需要时再填 **API Key**（本地服务通常不需要）。例如
   `https://api.anthropic.com`、`http://localhost:11434/v1`。服务列不出模型时，填上 **默认模型**。
5. 在端点那一行点 **测试**。测试会发一次必须调用工具的请求，因为助手只靠工具干活；不会调用工具的模型按失败报。

密钥加密保存在你的电脑上，只会发给你配置的那个端点。

## 开发

```bash
pnpm verify       # 类型检查、lint、样式 lint、架构检查、格式、单测、构建
pnpm guards       # 只跑样式与架构守卫（快）
pnpm e2e          # 浏览器冒烟测试，Tauri 模块走 mock
pnpm size         # 首屏体积预算（先 pnpm build）
cd src-tauri && cargo clippy --all-targets && cargo test
```

代码布局、规则以及钉住每条规则的测试见 [`docs/ENGINEERING.zh-CN.md`](docs/ENGINEERING.zh-CN.md)
（以英文版 [`docs/ENGINEERING.md`](docs/ENGINEERING.md) 为准）。

## 许可证

Eidon 采用 [Apache License 2.0](LICENSE) 许可。仓库里附带的第三方材料及其许可列在 [`NOTICE`](NOTICE) 里。
