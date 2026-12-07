# Eidon

[简体中文](README.zh-CN.md) · [Project site](https://katoumegumii.github.io/Eidon-oss/)

Eidon is a local-first desktop workspace for working with data. You import files or query a
database, every import becomes an immutable dataset version, and you lay tables, charts and notes
out on pages. An optional AI assistant can inspect your data and edit pages through a fixed set of
tools, and it asks before it changes anything.

Everything stays on your machine: metadata in SQLite, data in Parquet, queries in DuckDB, and keys
encrypted with a master key held in your operating system's credential store.

![Eidon: the assistant answers from a dataset and edits the page next to it](docs/screenshots/chat-and-page.png)

| Dataset preview with field profiles | Page editor | Settings: account, models and data connections |
| --- | --- | --- |
| ![Dataset preview](docs/screenshots/dataset.png) | ![Page editor](docs/screenshots/page-editor.png) | ![Settings](docs/screenshots/models.png) |

## Features

- **Import** CSV, Excel and JSON files, pasted tables, read-only queries against PostgreSQL,
  MySQL, SQLite or any MCP server that returns rows, and JSON from HTTP APIs (with paging).
- **Saved connections.** Add a PostgreSQL, MySQL, SQLite, MCP or HTTP API connection once in
  Settings. The New dataset menu is organized by method — SQL (database or MCP) and HTTP (API) —
  and the wizard lets you pick the saved connection.
  An HTTP API can authenticate with a token, a custom header, Basic, OAuth, or by signing in once in
  a login window; that session is kept in memory only. Connections and model endpoints show the
  service's icon, or one you choose.
- **Versioned datasets.** Each import or refresh creates a new version; old versions never change.
- **Composite datasets.** Join and filter other datasets visually, or write read-only SQL over them.
- **Pages.** Arrange charts (bar, line, area, pie, table), text and images on a free or grid canvas,
  with undo, layers and alignment tools.
- **Assistant.** Works with any Anthropic-compatible or OpenAI-compatible endpoint, including local
  servers such as Ollama, LM Studio or vLLM. Four permission levels, from read-only to automatic.
- **Workspace as a folder.** Projects, pages, sessions and datasets are plain files under one folder
  that you can back up or move as a whole.

## Install

Download the installer for your platform from the
[Releases](https://github.com/KatouMegumii/Eidon-oss/releases) page.

The installers are not signed with a paid developer certificate, so your system will warn you the
first time:

- **macOS:** open the app once, then go to **System Settings → Privacy & Security** and click
  **Open Anyway** next to the message about Eidon. Confirm in the dialog that follows.
- **Windows:** when SmartScreen shows "Windows protected your PC", click **More info**, then
  **Run anyway**.

Linux builds are produced from source (see below).

## Build from source

Requirements:

- Node.js 22 and pnpm 11 (`corepack enable`)
- Rust stable
- Platform dependencies for Tauri 2: Xcode Command Line Tools on macOS, the Microsoft C++ Build
  Tools and WebView2 on Windows, WebKitGTK and the usual build packages on Linux. See
  [Tauri's prerequisites](https://tauri.app/start/prerequisites/).

```bash
git clone https://github.com/KatouMegumii/Eidon-oss.git
cd Eidon-oss
pnpm install
pnpm tauri dev      # run the desktop app with hot reload
pnpm tauri build    # build an installer into src-tauri/target/release/bundle/
```

The first Rust build compiles DuckDB from source and takes a while. `pnpm dev` runs only the
frontend in a browser; backend calls are unavailable there.

### macOS: avoid repeated keychain prompts in development

Development builds are signed ad hoc, so their identity changes with every build and macOS asks
again for access to the keychain item that holds the master key. To sign them with a fixed local
identity instead, run this once:

```bash
./scripts/dev-signing-setup.sh
```

It creates a self-signed code-signing certificate named "Eidon Local Dev" in your login keychain.
The certificate never leaves your machine and cannot be used to publish builds. To remove it, delete
it in Keychain Access under **login → My Certificates**.

## Connect a model

The interface is currently in Chinese. The steps below give each label as it appears on screen,
with a translation.

The assistant needs one model endpoint:

1. Open settings: click your name at the bottom of the sidebar, then **设置** (Settings).
2. In the **模型** (Models) section, click **+** (添加端点, Add endpoint).
3. Pick a service (OpenAI, DeepSeek, OpenRouter, **本地 Ollama** (local Ollama)) or a protocol:
   **Anthropic** or **OpenAI 兼容** (OpenAI-compatible). A service fills in its Base URL for you.
4. Fill in **名称** (name), **Base URL** if it is empty and, if the service needs one, **API Key**.
   Local servers usually do not. Examples: `https://api.anthropic.com`, `http://localhost:11434/v1`.
   Set **默认模型** (default model) if the service cannot list its models.
5. Click **测试** (Test) on the endpoint's row. The test sends one request that must call a tool,
   because the assistant only works through tools; a model that cannot call tools is reported as a failure.

Keys are stored encrypted on your machine and are only ever sent to the endpoint you configured.

## Development

```bash
pnpm verify       # type-check, lint, style lint, architecture, format, unit tests, build
pnpm guards       # style and architecture guards only (fast)
pnpm e2e          # browser smoke tests with mocked Tauri modules
pnpm size         # first-screen bundle budget (run after pnpm build)
cd src-tauri && cargo clippy --all-targets && cargo test
```

The code layout, rules and the test that enforces each rule are in
[`docs/ENGINEERING.md`](docs/ENGINEERING.md).

## License

Eidon is licensed under the [Apache License 2.0](LICENSE). Third-party material bundled in this
repository and its licenses are listed in [`NOTICE`](NOTICE).
