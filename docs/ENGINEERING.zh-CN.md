# Eidon 工程指南

> 本文是 [`ENGINEERING.md`](ENGINEERING.md) 的中文译本，**以英文版为准**。两份章节号一一对应，
> 改一份就在同一个提交里改另一份。

这是 Eidon 唯一的一份工程参考：代码怎么布局、哪些规则成立、每条规则由哪个测试钉住。

视觉值（字号、间距、圆角、颜色）以 `src/styles/tokens.css` 为准。下面的表是查表用的副本；
与 `tokens.css` 不一致时以 `tokens.css` 为准，并回来改本文。

## 1. 产品与数据链路

Eidon 是一个本地优先的桌面工作台：导入数据、查询、把结果排到页面上。它不是托管的 BI 服务：
一切都在你的电脑上运行，AI 助手只做有界、可检查的工作。

```text
DataSource → ImportJob → DatasetVersion → QueryPlan → 图表组件 → 页面
```

- `Dataset` 属于工作区；项目通过 `ProjectDatasetLink` 引用它。
- 每次导入产生一个不可变的 `DatasetVersion`；刷新会建一个新版本。
- 内核来源：本地文件（CSV / Excel / JSON）、粘贴文本、复合数据集（对其它版本写 SQL）、
  数据库连接（PostgreSQL、MySQL、SQLite）、通用 MCP 服务与 HTTP API（REST 接口的 JSON 变成表）。
  插件可以再加（§7）。
- 元数据在 SQLite，分析数据在 Parquet，查询由 DuckDB 执行。
- 页面里有文本、图片、分割线、组合与图表组件。图表组件存的是图表配置；它的数据来自一个
  `QueryPlan`，由 Rust 校验后拼成 SQL。
- 工作区就是一个文件夹，里面的文件是真相（§8）。

技术栈：React 18、TypeScript、Vite、TanStack Query（服务端数据）、Zustand（客户端状态）、
Base UI（浮层）、Monaco（SQL 编辑）；Tauri 2、Rust、Tokio、reqwest、rusqlite、DuckDB。
助手回路用 `pi-agent-core` 与 `pi-ai`。

## 2. 目录与依赖方向

### 2.1 目录

```text
src/
├── app/          组装层：main / App / router / providers / 启动态
├── components/
│   ├── layout/   唯一外壳：AppShell → WorkspaceShell，页面上下文与动作槽位
│   ├── controls/ 设计系统原语（Button、IconButton、Switch、Select、Input、Tabs …）
│   ├── states/   空 / 错 / 加载 / 骨架
│   ├── modals/   DialogLayer、Modal、ConfirmDialog
│   └── …         通知、质量标记、图标
├── features/     领域切片：datasets、import、modeling、settings、tasks、templates
├── products/     子产品：canvas（页面编辑器）、agent（助手）
├── lib/          内核逻辑：invoke + *Api 适配层、query key、页面编辑器、ai、editor
├── store/        跨功能的 Zustand 状态
├── hooks/        共享行为（不装配 UI）
├── contracts/    跨产品的类型与端口
├── connectors/   缺省的连接器入口（什么都不注册）
└── styles/       token、全局样式、样式契约测试
src-tauri/src/
├── commands/     Tauri 命令：校验 DTO 后转交
├── services/     业务逻辑
├── repo/         SQLite 读写
├── domain/       DTO 与领域类型
└── db/           连接与迁移
```

目录名就是层名。不要新建 `src/ui`、`src/core`、`src/shell`、`src/pages`：
同一层有两个家，就会有同一件东西的两份实现。

### 2.2 谁可以 import 谁

| 从 | 可以依赖 | 禁止 |
| --- | --- | --- |
| `app` | `components/layout`、`features/*/index`、`products/*/{index,manifest,entry}`、`contracts`、`lib`、`store` | 深挖 feature 或 product 内部 |
| `components/layout` | `components/{controls,states,modals,icons}`、`lib`、`store` | `features`、`products`（由 app 通过 props 与槽位注入） |
| `features/x` | `components/controls`、`components/states`、`lib`、`store`、`hooks`、`contracts`；别的 feature 只走它的 `index.ts` | `app`、外壳内部件、`products` |
| `products/x` | 自己的文件、`components/controls`、`lib`、`store`、`contracts` | `app`、`features`、别的 product |
| `components/controls` | React 与 `lib` 里的纯函数 | layout、features、products、app |
| `lib`、`store`、`hooks` | 内核与第三方代码 | 任何 UI |

运行时依赖环必须为 0（`import type` 不算）。`pnpm arch` 检查以上全部。

### 2.3 新代码放哪

| 要加的东西 | 放哪 | 约束 |
| --- | --- | --- |
| 没有独立交互模型的页面 | `features/<domain>/` | 路由页 ≤200 行；取数进 hook、逻辑进 `lib`；`index.ts` 是公共面；router 里 `lazy()` |
| 画布 / 对话这类屏 | `products/<name>/` | 先过子产品判据（§4.4）；`manifest` + `index` + `entry`；路由级 CSS，限定在 `[data-product]` 下 |
| 共享控件 | `components/controls/` | 先落原语，再加守卫；业务代码不手写原语类名 |
| 后端调用 | `lib/<name>Api.ts` → `lib/invoke` | feature 与组件不直接调 `invoke`；错误统一成 `AppInvokeError` |
| 界面里的服务端数据 | `useQuery` 的 hook | key 只写在 `lib/queryKeys.ts`；改数据按前缀失效；store 里不存副本 |
| 跨功能的客户端状态 | `store/` | 单功能的状态留在功能里 |
| 纯逻辑 | `lib/` | 不碰 DOM；能单测的判定不留在组件里 |
| 样式 | 同域的 CSS | 只用 token；一个 BEM 块只在一个文件；进对应的 `@layer`（§5.5） |

### 2.4 三个 SOP

下面三件事各只有一条路。三条都以 PR 清单（`.github/pull_request_template.md`）收尾；
加了守卫的，还要在守卫表（§9）里登记一行。

**加一个 token**
1. 先看 §5 的档位，有合适的就复用。
2. 写进 `src/styles/tokens.css`，明暗两套值都给。
3. 同步本文 §5 的查表。
4. 跑 `pnpm guards`：`lint:css`、`subProductTokens`、`cssSyntax` 必须绿。
5. 把调用处的字面量换掉；用 `pnpm tokens` 重新生成对照页。

**加一个原语**
1. 在 §5.3 的原语清单里登记。
2. 在 `components/controls/` 里实现：只拼类名，不改默认行为。
3. 加一条守卫，故意改坏一次确认它会红，再登记到 §9。
4. 一处一处迁移调用点，把 `primitives.test.ts` 的白名单删短。
5. 跑 `pnpm guards` 与 `pnpm verify`。

**加一个页面**
1. 用 §2.3 的表决定放 `features/` 还是 `products/`。
2. 路由页控制在 200 行以内：取数进 hook、变换进 `lib`、渲染进子组件。
3. 在 router 里用 `lazy()` 注册；页面不 import 外壳。
4. 样式写进同域的 CSS，只用 token。
5. 跑 `pnpm guards`；主干路径上的页面再补一条 `e2e`。

### 2.5 尺寸上限

| 对象 | 上限 | 守卫 |
| --- | --- | --- |
| 路由页 | 200 行，没有例外 | `src/pageWiring.test.ts` |
| 新源文件 | 400 行；超过的老文件在基线里，只许变短 | `src/structure.test.ts` |
| 函数 | 600 行及以上算巨函数；登记在案的只许变小 | `src/functionSize.test.ts` |
| 测试文件 | 1000 行 | `src/testFileSize.test.ts` |

不往基线里的文件或函数加代码，先抽出去。基线条目变小了，就在同一个改动里把上限调低。

## 3. 硬规则

每条规则后面一句理由。要打破其中一条，需要一个明确的决定，而不是绕过去。

- **密钥不进 webview。** token 在 `services/keychain.rs`（AES-256-GCM 文件，主密钥在系统凭据库），
  SQLite 只存引用，界面只拿打码后的值。理由：webview 里的东西会经日志、开发者工具或被攻破的页面泄露。
- **密钥只有一个存处。** 不另开文件、不进 SQLite 列、不从环境变量兜底。理由：两份存处一定会漂。
- **不记录 token、OAuth code、cookie 与敏感请求头**；错误里的响应体要脱敏（`error::redact_body`）。
  理由：日志会被贴进 issue。
- **webview 不能替凭据选主机。** 它只给端点 id 与路径；Rust 从库里读 base URL，只放行
  `/v1/messages`（Anthropic）或 `/chat/completions`（OpenAI 兼容）。理由：否则一个页面就能把你的 key 发到任何地方。
- **IPC 只经 `lib/*Api.ts`。** 命令校验 DTO 后交给 service。理由：参数名、错误映射与评审只有一处。
- **SQL 只读，由 Rust 强制。** 单条语句、`sql_guard` 检查、外部数据库走只读事务、表名只能是这次查询
  声明的版本、有超时与行数上限。SQL 文本不写进应用日志。理由：前端不是信任边界。
- **HTTP API 的请求不离开连接的主机。** 连接只存根地址与认证；导入给的是相对路径，不许越出根地址
  （不许完整地址、`//`、`..` 与编码过的分隔符，拼好之后再核一次）。重定向只跟同一主机，每次请求有超时
  与响应体大小上限，分页有页数上限，总行数与数据库同一个上限。请求头的值与 token 是密钥，在钥匙串里，
  从不写进日志；错误只带状态码与脱敏过的响应体。请求按填的原样发：`POST` 不是只读的，请求由你自己定。
  理由：凭据不能被带到别的主机，失控的接口也不能耗尽内存。
- **浏览器登录只取得用户自己的会话，别的不做。** HTTP API 连接可以在一个登录窗口里登一次来认证
  （`services::browser_session`）。这个窗口没有 IPC（任何 capability 都不匹配它的 `browser-login-` 标签，
  也都不许有 `remote`，`src/app/tauriConfig.test.ts` 两样都查）、不注入脚本、不读 DOM；标题显示当前主机，
  只许去 http(s)。每条连接有自己的 WebView 存储：Windows 与 Linux 是数据目录，macOS 14+ 是数据存储标识，
  更老的 macOS 用共用存储、断开时删掉这个主机的 Cookie。Cookie 只在内存里，不进钥匙串、日志与错误，
  每个请求按 RFC 6265 挑（domain-match 含父域、Path、Secure）。连接的检测路径返回 2xx 的 JSON 才算登录了；
  取数遇到 401、被重定向到别的主机或回来的是 HTML 页，就把会话标成失效，应用不自己重新登录。
  自定义请求头不许是 `Cookie`。理由：远端页面碰不到应用，会话也不会被存下或发到别处。
- **前端不提交 SQL，只有一个有界的例外**：用户自己写的复合数据集本身就是 SQL，只对声明的版本注册，
  上限与 `QueryPlan` 相同。
- **界面只拿预览、分页与聚合，不拿整个数据集。** 理由：内存与 IPC 的开销。
- **导入是确定性的。** 导入里不调 AI；助手通过有界工具查看 schema、profile 与样本。
- **长任务走任务**：真实进度、可取消、超时、清理、结构化错误。
- **OAuth 回调绑定 `127.0.0.1`** 并校验 `state`；文件路径要校验；不做通用爬虫，不向远程页面开放宽泛的 IPC。
  数据只从 JSON 接口来：不解析 HTML、不注入脚本；浏览器登录只用来取得用户自己的会话。
- **发布包关闭开发者工具**，也不带配了一半的自动更新。
- **CSP 目前仍是 `null`。** 这是已知的缺口，不是疏忽：主窗口不加载远程页面，打包的前端是它唯一的来源
  （登录窗口加载远程页面，但没有 IPC）。
  加策略需要把 Monaco 的 worker 与内联样式过一遍；在那之前，`src/app/tauriConfig.test.ts` 要求这条说明留在这里。

## 4. 外壳与页面

### 4.1 一条外壳、一个标题

- 只有一条外壳：`AppShell → WorkspaceShell`（侧栏、顶栏、内容列）。页面编辑器是这条外壳里的全宽页，
  不是第二条外壳。
- 一个视口只有一条顶栏、一个 logo、一个 `父 / 当前` 标题。页面动作放进 `usePageActions` 槽位；
  页面不自己画标题栏。
- 宽窄由 `isFullBleedRoute` 决定：数据集列表与详情、页面编辑器、对话加页面的分栏是全宽；其余走宽栏。
- macOS 用统一工具栏；Windows 用应用顶栏加页面上下文栏。两者读同一个上下文模型（`parent`、`current`、`actions`）。

### 4.2 面板与分割线

- 一个页面只用一种面板：卡片式（`.pane-root` / `.pane`）或贴边分割（`pane-root--flush`）。
- 所有可拖边界都是 `<Splitter/>`。它本身就是那条 1px 的线；hover 与拖动只改颜色。
  它两侧的面板不画边框。不可拖的固定缝用 `variant="static"`。
- 任何"按下并移动"的手势：按下时 `preventDefault()`，开始与结束调 `lockDrag()` / `unlockDrag()`
  （`lib/splitterDrag.ts`），那块面设 `user-select: none`，拖动时不会选中文字。

### 4.3 浮层

- 画布以外的菜单用 `controls/Menu.tsx`；锚定浮层用 `controls/AnchoredLayer.tsx`；模态用
  `modals/DialogLayer.tsx`。三者都包着 Base UI。不手写 `position: fixed` 的遮罩、document 监听或 Esc 处理。
- 画布里的浮层挂在产品根（`[data-product]`）下，不挂 `body`，这样画布的样式才生效。
- 外壳里懒加载 `Menu` 与弹窗；静态引入会把 Base UI 拖进首屏包。
- 悬停说明写 `data-tooltip="…"`，由 `TooltipLayer` 统一渲染。不用原生 `title`。

### 4.4 子产品

一屏满足下列多数条件才算子产品：自己的交互模型、自己的状态机、自己的性能约束、自己的测试策略。
目前是画布编辑器与助手。

| 层 | 子产品可以 | 约束 |
| --- | --- | --- |
| 布局与骨架 | 自己拥有 | 工具栏、栏位、画布几何 |
| 密度 | 选一档 | 只用已有的 `--text-*`、`--control-h-*`、`--row-h-*` 档 |
| 领域材质 | 自己定义 | 只许 `--canvas-*` |
| 颜色、字号梯、圆角、控件、状态、动效 | **必须共享** | 全局 token 与 `components/controls` |

产品 CSS 由产品的路由页引入，限定在它的根节点下。画布的样式表
`products/canvas/dashboardBuilder.css` 整份限定在 `.dash` 之下。

### 4.5 显隐与动效

- 不要只靠 CSS 藏界面（`:hover`、`opacity: 0`、`visibility: hidden`）。应用的 WebView 对不再绘制的层
  可能留下旧像素。不该显示的就不渲染，并留一个定高的空盒，布局不跳。
- 容器在动的那一程，内容跟着容器走。画布缩放不要每帧重算，结束时落位一次。
- 尊重 `prefers-reduced-motion`。时长：hover 100–120ms、按钮 100ms、浮层 140–180ms、弹窗 180–240ms，ease-out。

## 5. 设计系统

系统字体栈、4px 间距网格、分档圆角、语义色、细分隔线、不用装饰性阴影。**少写文字**：
结构、图标或位置能说清的，就不加一句话。需要解释的按需放进 tooltip。错误只说什么没成，不说该去点哪里。

### 5.1 档位

字号（`--text-*` / `--lh-*`）：

| 档 | 字号 / 行高 | 用在哪 |
| --- | --- | --- |
| caption | 11 / 16 | 徽章、小标签 |
| callout | 12 / 18 | 辅助文字、悬停说明 |
| control | 13 / 20 | 下拉触发器、菜单行、列表项 |
| body | 14 / 22 | 默认正文、按钮、输入框、导航行 |
| card | 16 / 24 | 卡片标题 |
| section | 20 / 28 | 区块标题 |
| title | 24 / 32 | 页面标题 |

字重：400 / 500 / 600 / 700。一个组件最多三层文字。字体：`--font-sans`（系统 UI 字体，中文用 PingFang SC）
与 `--font-mono`；不回落衬线字体，不打包 SF Pro。

间距：`--sp-1` 4、`--sp-2` 8、`--sp-3` 12、`--sp-4` 16、`--sp-5` 20、`--sp-6` 24、`--sp-8` 32、
`--sp-12` 48。3px 及以下的缝可以写字面量。

圆角：`--r-xs` 4（色块、勾选框）、`--r-sm` 8（≤30px 的控件）、`--r-md` 12（32–56px 的行、按钮、输入框）、
`--r-lg` 16（卡片、浮层）、`--r-xl` 20（气泡）、`--r-2xl` 28（整块面板、弹窗）、`--r-full`（胶囊、头像）。
高度 30px 及以下的元素不用 `--r-md` 及以上。

高度：控件 `--control-h-sm/md/lg/cta` = 24 / 28 / 32 / 36；行 `--row-h-sm/md/lg` = 30 / 32 / 34。

层级（`z-index`）：`--z-content` 0、`--z-panel` 10、`--z-float` 20、`--z-chrome` 40、
`--z-chrome-menu` 70、`--z-menu` 999、`--z-modal` 1000、`--z-tooltip` 1500、`--z-toast` 2000、
`--z-drag` 9999。同一个层叠上下文里的 1–8 可以写字面量；9 及以上一律用 token。

### 5.2 颜色与状态

只用语义 token；`tokens.css` 之外没有颜色字面量（含 `rgb()` / `hsl()`）。
分组：表层（`--bg-*`）、文字（`--text-*`）、分隔（`--separator-*`）、强调（`--accent-*`）、
状态（`--status-*`）、图表色板（`--chart-*`）、阴影（`--shadow-*`，只给浮层）、过渡时长（`--dur-*`）。
明暗两套成对定义。

| 状态 | 背景 | 文字 / 图标 |
| --- | --- | --- |
| 选项行 hover | `--row-hover`（灰） | 不变 |
| 动作行 hover | `--accent-soft-hover` | 强调色 |
| 选中 | `--accent-soft` | 强调色；hover 不许把它压回灰 |
| 危险 hover（✕、删除） | `--error-soft-active` | `--status-error` |
| 按下 | `--bg-pressed` | — |

一个视口只有一个强调色。同一个状态不同时叠背景、边框、加粗与色条。颜色由行拥有，图标继承 `currentColor`。
面板与卡片靠 1px 边框分界；阴影只属于浮层。聚焦只显示光标，不画蓝色焦点环；键盘聚焦用 `:focus-visible`。
滚动条是悬浮式的，只在 hover 时出现（全局，在 `tokens.css` 里）。

### 5.3 原语

`Button`、`IconButton`（中性 / 主要 / 弱化 / 危险）、`Switch`、`Tabs`、`Badge`、`FieldRow`、
`Select`、`Input`、`NumberField`、`Popover`、`Menu`、`MenuRows`、`ColorPicker`、`CollapsibleSection`、
`Range`、`Splitter`、`Modal`、`ConfirmDialog`，以及 `states/*` 组件。它们只住在
`components/controls` 与 `components/modals`。业务代码不写 `className="btn …"`、`iconbtn`、
`role="switch"` 或 `field-row-label`。所有 ✕ 与删除控件都用危险档。

`Button` 的主操作用 `primary`；与 `Select` 并排的次要动作（设置里的行动作、表单的取消与返回）用 `outline`：
高度、底色、描边、圆角和字号都与 `Select` 默认档相同，一排控件看起来是一套。

表格共用 `src/styles/tables.css` 里的一份表头契约：每一族表格只设 `--table-th-*` 变量，
分三档密度（compact、default、prose），最多七族。插件导入向导的预览表挂上 `import-preview-table` 类就进入契约。

### 5.4 内联样式

`style={{}}` 只放几何与运行时数据（尺寸、位移、缩放、进度、缩进）。颜色、字号、圆角与字体走 token
或样式表。唯一的例外是 Monaco 的 `fontFamily`，它必须是纯字符串，只在 `lib/editor/editorSettings.ts` 里写一份。

### 5.5 层序

整个应用只在 `src/styles/layers.css` 里声明一次层序：

```css
@layer base, primitives, layout, pages, products;
```

`layers.css` 是应用引入的第一份样式表。每份样式表进它目录对应的层：token 在 `base`；控件模块、状态件、
弹窗与表格在 `primitives`；外壳网格在 `layout`；功能的样式表在 `pages`；产品的样式表在 `products`。
后面的层压过前面的层，与特异性无关。不在任何层里的规则压过所有层，所以新样式表必须进层。
高层覆盖原语时，不要覆盖原语的状态会改的属性（颜色、底色、边框色），否则就把那几个状态一起补上。

`*.module.css` 里的类名是哈希过的（`btn--tool_m3fa9c1`）。只能经 `styles.x` 拿到；要定位原语，传你自己的
`className`；代码里要找到它，用语义钩子，例如 `[role='switch']` 或 `[data-splitter]`。模块使用
`localsConvention: 'camelCaseOnly'`，`.btn--icon` 与 `.btn__icon` 会撞成同一个键；转换之后类名要互不相同。

### 5.6 样式契约的三档

写样式或搬样式之前，先定它属于哪一档。

| 档 | 判据 | 现在属于它的 | 写法 |
| --- | --- | --- | --- |
| **必须全局（唯一一份）** | 它输出变量，或同一个值要作用于互不相关的组件 | `styles/tokens.css`、`styles/tables.css` | 保持全局引入；不改成模块 |
| **必须模块（跟着组件走）** | 只服务一个组件 | `Badge`、`CollapsibleSection`、`Switch`、`IconButton`、`Popover`、`Splitter`、`Button` | `import styles from './X.module.css'` |
| **先组件化、才能模块化** | 跨组件，但必须只有一份 | 分割线，现在是 `<Splitter/>` | 只经组件使用 |

判定顺序：只输出变量 → 全局；只服务一个组件 → 模块；跨组件但唯一 → 先组件化；
都不是（页面网格、外壳布局）→ 保持全局，按 §5.5 管层序。

样式搬进模块后，读 CSS 文本的守卫可能"绿但瞎"。每搬一个文件：注入一次违规确认守卫会红；
值类检查交给 Stylelint；几何类检查改成渲染原语、读 computed style；跑 `pnpm style:diff`，必须 0 差异。

## 6. 助手运行时

助手回路跑在 webview 里，因为它的工具要操作画布。凭据留在 Rust。

- **代理。** 每次模型调用都经 `ai_proxy_stream`：webview 给端点 id、路径与 JSON 请求体；Rust 挂上凭据，
  把响应以 base64 分块原样流回。模型提供方托管的端点回 401 时，Rust 向提供方要一个新 token 再试一次。
- **端点。** 两种协议：Anthropic Messages 与 OpenAI 兼容的 Chat Completions（覆盖 OpenAI、DeepSeek、
  Ollama、LM Studio、vLLM 等）。本地服务可以不配 key。「测试」发一次必须调用工具的请求，因为助手只靠工具干活。
- **档位。** 一条轴四档：`readonly`、`plan`、`approve`、`auto`。只读与计划两档只给模型读工具，
  写工具根本不在它手里。写工具先生成一份纯函数的预览，`approve` 档下由用户确认后才执行。
- **工具。** 每个工具都包一条已有命令，并声明权限与输出上限。分组：数据（列出、查看、预览、只读 SQL、
  profile、建与改数据集）、画布（读页面、改组件、读改图表、整页设置）、工作区（页面、项目）、
  规划（`todo_write`、`ask_user_question`、目标）、记忆（`remember`、`forget_memory`、`list_memories`）。
  摘要都有上限；被截断的置 `truncated`，不完整的标 `quality`。
- **护栏。** 每次请求最多 40 次工具调用，每个工具 60 秒；同一调用连续失败两次、同一工具连续失败三次即拦下，
  返回模型读得懂的错误（`lib/ai/guards.ts`、`toolTimeout.ts`）。
- **上下文。** 档位说明与当前界面在 `transformContext` 里每请求追加，不写进 transcript：路由、项目 / 页面 /
  数据集 id、画布选区（最多 20 个组件）、打开版本的可见字段（最多 40 个，只读查询缓存）、最新一条用户消息的
  `@` 引用、记忆（12 条 / 1,600 字）与会话目标。这一步只读缓存，从不等 IPC。
- **压缩。** 请求超出预算时，最近几轮原样保留，更早的折成确定性的摘要。transcript 本身不改写。
- **会话日志。** 每段会话一个只追加的 JSONL 文件。记录种类：`hdr`、`msg`（从第 `base` 条起整段替换；
  普通一轮就是纯追加）、`meta`（稀疏补丁）与 `run`（运行账本）。每行带单调的 `seq` 与 SHA-256；
  读到第一条坏行就停，撕裂的尾巴只丢最后一批。图片只存一份，在 `attachments/<sha256>.<ext>`。

## 7. 数据源插件接口

需要配置或有自己向导的连接器是插件。内核按 id 查表，从不按来源名写分支。插件没装时平稳降级：
它的数据集照常打开、照常查询；只是不能新建，它在设置里的行也不出现。

### 7.1 前端：`lib/connectorRegistry`

插件在首帧渲染之前、由 `@eidon/connectors` 别名背后的模块注册一次。缺省指向 `src/connectors/none.ts`，
它什么都不注册。`connectors.config.ts` 为 Vite 与 Vitest 选定目标，`tsconfig.json` 映射同一个别名。

```ts
registerImportSource({ id, label, icon, Wizard, wide? })   // 「新建数据集」里的一项
registerSourceRenderer({ kind, label, icon, lineage, usageLabel }) // 血缘 / 使用情况 / 列表的渲染
registerConnectionRow({ id, Row, restoreOnBoot? })         // 设置 → 数据 里的一条连接
registerConnectionType({ id, label, icon, onAdd, useConnected?, rowId? }) // 数据 → + 类型格子里的一格
registerEndpointPreset({ id, label, icon, onAdd, useConnected?, rowId? }) // 模型 → + 类型格子里的一格
registerEndpointExtension({ provider, Extend, restoreOnBoot? }) // 往托管端点那一行里补东西
registerAccountLink({ id, label, Row, useStatus?, restoreOnBoot? }) // 设置 → 账户 里的一条已关联账号
registerSettingsProvider({ id, Provider })                 // 插件几条行共用的状态
```

- 连接、模型端点、已关联账号都画成同一种**身份行**（`features/settings/components/IdentityRow.tsx`）：
  图标、名字、一行说明、右侧一个可选的值、状态（点加短词，颜色从不单独表意）、一个主要动作，
  其余动作进 `⋯` 菜单。有 `detail` 的行可以原地展开，一个列表一次只展开一行。
- `Row` 是一个组件，把 `IdentityRowView` 交给 `children`（render prop），所以能懒加载。名字、说明、
  状态、动作和 `detail` 由插件给，状态留在插件自己的 `Provider` 里。插件的连接行和内核的连接在
  同一个列表里，排在内核的后面。
- `Extend` 拿到端点 id，给 `provider` 列与它相同的端点返回一份 `EndpointExtensionView`（`status`、
  额外的 `actions`、额外的 `detail`）。`provider` 有值却没有插件扩展的端点，状态显示「未装插件」。
- 新增连接或端点先选类型：一组格子（按钮，方向键在格子之间移动），内核的类型在前（PostgreSQL、
  MySQL、SQLite、MCP；两种协议与常见服务预设），插件的类型在后。选内核类型进它的表单，类型已经定好。
  选插件类型调 `onAdd`，开始插件自己的流程。一个应用只有一条的插件已经连上时（`useConnected()`），
  格子标「已连接」，选它就展开并聚焦已有的那一行（`rowId`，缺省是 `id`）。
- 已关联账号的 `useStatus()` 给得出名字、且与本机资料不同时，内核在它那一行上加「填充资料」。

- 向导拿到 `ImportWizardProps`（项目、重新导入的目标数据集、回调，以及可选的 `initialConnectionId`）。
  插件用自己的命令取数、写一个临时文件，再启动内核的文件导入，所以版本、进度、取消与血缘都留在内核的
  流水线里。插件的向导可以不理 `initialConnectionId`。
- 导入菜单（`features/import/useImportSourceEntries.tsx`，「新建数据集」下拉与空态来源格子共用）依次是：
  本地文件、粘贴数据、已存的连接（最多 6 条，按后端给的顺序即最近用过的在前；其余进「更多连接…」，
  按名字、类型、主机搜索）、「添加连接…」、插件来源、复合数据集。连接读 `dataConnections()` 这条 query，与设置页同一份缓存。
  选一条连接得到来源 `<sourceId>@<connectionId>`（`lib/importSources.tsx` 的 `connectionSource` /
  `parseImportSource`），向导打开时就预选这条连接。重新导入仍按来源快照预选连接。
- 注册的组件用 `lazyComponent`（`lib/lazyComponent.tsx`）包一层。注册发生在首帧之前，静态引入会把向导和
  它的弹窗拖进首屏包（`pnpm size`）。
- 插件的 query key 留在插件里。内核的 key 只写在 `lib/queryKeys.ts`。

### 7.2 后端：`services/datasource` 与 `services/model_provider`

```rust
pub trait DataSourceAdapter: Send + Sync {
    fn kind(&self) -> &'static str;                 // datasets.source_kind 里的那个字符串
    fn prepare_origin(&self, detail: Value) -> Result<PreparedOrigin, AppError>; // 先验，导入后记
    fn read_origin(&self, conn: &Connection, dataset_id: &str) -> Result<Option<OriginSnapshot>, AppError>;
}

pub trait ModelProvider: Send + Sync {   // 签名有简化，以源码为准
    fn id(&self) -> &'static str;                   // ai_endpoints.provider 里的那个字符串
    fn token(&self, ctx, endpoint)    -> BoxFuture<Result<Option<String>, AppError>>;
    fn refresh(&self, ctx, endpoint)  -> BoxFuture<Result<Option<String>, AppError>>; // 401 之后
    fn models(&self, ctx, endpoint, token) -> BoxFuture<Result<Option<Vec<EndpointModel>>, AppError>>;
    fn quota(&self, ctx, endpoint)    -> BoxFuture<Result<Option<EndpointQuota>, AppError>>;
}
```

- `AppState.sources`（`DataSourceRegistry`）只管两件事：能不能新建这种来源的数据集、记它的来源快照。
  `SourceKind` 是开放字符串，读路径从不需要插件。
- `read_origin` 交回插件自己那部分快照。内核把它作为 `origin`（不透明的 JSON）加上 `source_truncated`
  交给前端，由插件注册的渲染器解读。
- `AppState.model_providers` 服务 `provider` 列有值的端点。没有提供方时内核读手填的 key；
  提供方不认识时报「插件未安装」。
- 插件的长任务登记在 `AppState.plugin_tasks`，切换工作区时据此提醒。
- 插件命令遵守与内核命令相同的规则（§3）：校验 DTO、响应里不带密钥、`rename_all = "snake_case"`、
  前端配一个 `*Api.ts` 适配层。

## 8. 落盘、备份与恢复

### 8.1 磁盘上有什么

**工作区**是一个文件夹（缺省 `~/Eidon/`），可以整个拷走。切换工作区会重启应用，因为命令读的是启动时固定的路径。

| 路径 | 内容 |
| --- | --- |
| `eidon.workspace.json` | 工作区身份（id、名字、schema 版本） |
| `projects/<名字>--<id8>/` | `project.json`、`pages/*.page.json`、`sessions/*.session.jsonl`、`assets/` |
| `datasets/<id>/dataset.json`、`<version>/version.json`、`data_*.parquet` | 数据集与版本元数据、不可变的数据 |
| `sql/`、`sessions/`、`attachments/` | SQL 文件、全局会话、按内容寻址的图片 |
| `.eidon/workspace.db` | 工作区元数据与可重建的索引（`page_index`、`session_index`） |
| `.eidon/backups/snapshots/` | 启动快照（清单与数据库），保留最近 7 份 |
| `.eidon/trash/` | 删掉的项目、页面与会话，直到你清空 |

**应用数据目录**（macOS `~/Library/Application Support/Eidon/`、Windows `%APPDATA%\Eidon\`、
Linux `~/.local/share/Eidon/`）放跨工作区的状态：`app.db`（端点、本机资料、数据连接）、
`config.json`（当前与最近打开的工作区）、`secrets.dat` 与 `icons/`（连接与端点的自选图片，只收 PNG / JPEG / WebP、≤256 KB）。

- 文件是真相。库里的索引是缓存；`workspace_repair` 可以重建它们。
- 保存页面是原子写（临时文件 + rename），带 `revision`；磁盘上的文件被改过时，保存返回 `CONFLICT`，不覆盖。
- 读数据集以库为准，只有库里一个数据集都没有时才按文件兜底。
- 删除挪进工作区回收站；清空是手动的。
- 启动不会悄悄落到别的工作区：工作区不见了或坏了，会弹原生对话框。`workspace_health` 只报告问题，不自己修数据。

### 8.2 备份与恢复

```bash
./scripts/backup-workspace.sh                 # ~/Eidon → ~/Eidon-backups/<时间戳>/
./scripts/backup-workspace.sh /path/to/ws /path/to/backup
```

两个数据库都是 WAL 模式。只拷主文件可能得到一份旧数据库，所以脚本用 SQLite 的在线备份、整目录拷贝，
并检查 `integrity_check`、行数与 Parquet 的头尾标记。应用数据（`app.db`、`config.json`、`secrets.dat`）
不在脚本里；在它旁边用 `sqlite3 "file:…/app.db?mode=ro" ".backup '…'"` 加普通拷贝一起备份。
不要把 `secrets.dat` 发给任何人。

恢复时：退出应用，把当前目录挪开（不要覆盖），把备份拷回去，再查三件事：`PRAGMA integrity_check`
是 `ok`、行数对得上、每个 Parquet 文件头尾都是 `PAR1`。"应用能打开"不算恢复成功。

## 9. 守卫与提交前检查

守卫是钉住一条规则的测试。每条守卫都必须证明过：规则被打破时它会红。守卫红了改代码，不改守卫。棘轮只许变短。

| 守卫 | 规则 |
| --- | --- |
| `src/structure.test.ts` | 层间方向、零消费者文件、新文件 ≤400 行、query key 只在一个文件 |
| `src/ipcBoundary.test.ts` | `invoke` 只从 `lib` 适配层出去 |
| `src/pageWiring.test.ts` | 路由页 ≤200 行 |
| `src/productBoundary.test.ts` | 产品公共面；外壳不 import 产品 |
| `src/functionSize.test.ts` | 巨函数只许变小 |
| `src/testFileSize.test.ts` | 测试文件 ≤1000 行 |
| `src/inlineStyleTokens.test.ts` | 内联样式不带视觉值 |
| `src/components/controls/primitives.test.ts` | 不手拼原语；字段格式弹窗只有一份（`modal--field-format`）；弹窗壳（`.modal-overlay`、`aria-modal`）只在 `DialogLayer`；数字走 `NumberField`；文本走 `Input`；表格最多七族 |
| `src/products/canvas/dashboardBuilder.test.ts` | 画布 CSS 限定在 `.dash` 下、按路由加载、与菜单基准档一致 |
| `src/products/canvas/workbenchControls.test.ts` | 工作台平行控件的数量冻结 |
| `src/docs/designSystemGuards.test.ts` | 本表指向真实文件；§5.6 保持完整 |
| `src/app/resilienceWiring.test.ts` | 错误边界、陷阱与焦点归还真的接上了 |
| `src/app/tauriConfig.test.ts` | 关开发者工具；不带配了一半的自动更新；CSP 缺口记在 §3 |
| `src/docs/deliveryProcess.test.ts` | §2.4 的 SOP、PR 清单、CI 跑 `size` 与 `e2e` |
| `src/docs/workspaceInvariants.test.ts` | 删除走回收站、列表先对账再用索引、快照留 7 份、启动不回退 |
| `src/styles/agentActionsReveal.test.ts` | 消息动作行不靠 CSS 藏，不显示就不渲染 |
| `src/styles/agentWindow.test.ts` | 助手不是模态：只有模态会压暗页面 |
| `src/styles/analysis.scroll.test.ts` | 结果区在自己里面滚动 |
| `src/styles/blockOwnership.test.ts` | 一个 BEM 块只在一个文件 |
| `src/styles/controlHeights.test.ts` | 控件四档高度、行三档高度 |
| `src/styles/createDatasetWizard.test.ts` | 导入弹窗贴齐边缘；分割线是 `Splitter`；工具栏按钮共用 |
| `src/styles/credentials.test.ts` | 资源概览的比例条保持形状 |
| `src/styles/cssLayers.test.ts` | 每份样式表进且只进它的层；`layers.css` 最先 |
| `src/styles/cssModulesContract.test.ts` | 模块类名是哈希的，不许按字符串引用 |
| `src/styles/cssSyntax.test.ts` | 花括号配平、属性名不被切断、没有 `1var(` 这种粘连、自定义属性不许自引用（`--x: var(--x)`） |
| `src/styles/datasetList.test.ts` | 数据集列表不套卡片 |
| `src/styles/dragGhost.test.ts` | 拖动虚影只有一份实现 |
| `src/styles/fieldCard.test.ts` | 覆盖 `IconButton` 要用组合选择器 |
| `src/styles/pageEditor.test.ts` | 画布把手与参考线的不变量 |
| `src/styles/sessionStats.test.ts` | 会话统计条保持形状 |
| `src/styles/sidebarDsh.test.ts` | 侧栏与主视区的度量 |
| `src/styles/spacingGrid.test.ts` | 页面样式表里的 4px 网格 |
| `src/styles/stateRecipes.test.ts` | hover、选中与图标继承的配方 |
| `src/styles/stylelintGate.test.ts` | 颜色、阴影、时长与字体零字面量（规则在 `stylelint.config.mjs`） |
| `src/styles/subProductTokens.test.ts` | 子产品的字面量只许变少 |
| `src/styles/tableContract.test.ts` | 一份表头契约、三档密度 |
| `src/styles/tokenSemantics.test.ts` | `--row-hover` / `--accent-soft-hover` 的语义 |
| `src/styles/topbarLayers.test.ts` | 顶栏固定按钮在页面内容之上 |
| `src/styles/turnMenu.test.ts` | 会话导航下拉与侧栏菜单一致 |
| `src/styles/turnRail.test.ts` | 轮次轨道保持形状 |
| `src/styles/typography.test.ts` | 字号、字重与行高的阶梯 |
| `src/styles/zIndexLayers.test.ts` | z-index 表；画布内的局部层只许变少 |

`pnpm arch`（`.dependency-cruiser.cjs`）另外检查层间方向、运行时依赖环为 0、产品边界与 IPC 的 import 规则。

加守卫：写测试，故意打破规则一次看它变红，加进 `pnpm guards`，在这里加一行。守卫文件漏登、登了两次、
或登了但已不存在，`src/docs/guardAudit.test.ts` 都会红。

提交前：

```bash
pnpm type-check && pnpm lint      # 每次都跑
pnpm guards                       # 样式与架构守卫（快）
pnpm test                         # 全部单测
pnpm build && pnpm size           # 动了 CSS 就要构建；size 守住首屏体积
pnpm e2e                          # 浏览器冒烟，Tauri 模块走 mock
cd src-tauri && cargo clippy --all-targets && cargo test
```

`pnpm verify` 一次跑完类型检查、lint、Stylelint、`arch`、格式检查、单测与构建。
CI 在每次 push 上跑前端检查；打 tag 时跑发布构建。只改外观的检查（`pnpm style:diff`）手动跑，
因为 Linux 与 macOS 的字体不同。
