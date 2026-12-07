# Eidon engineering guide

This is the single engineering reference for Eidon: how the code is laid out, which rules hold,
and which test enforces each rule. The Chinese translation is
[`ENGINEERING.zh-CN.md`](ENGINEERING.zh-CN.md); when the two differ, this English version wins.
Section numbers match one to one, and a change to one file goes into the same commit as the other.

Values (font sizes, spacing, radii, colors) live in `src/styles/tokens.css`. The tables below are a
lookup copy; if they disagree with `tokens.css`, `tokens.css` is right and this file should be fixed.

## 1. Product and data flow

Eidon is a local-first desktop workspace. You import data, query it, and lay results out on pages.
It is not a hosted BI service: everything runs on your machine, and the AI assistant only does
bounded, inspectable work.

```text
DataSource → ImportJob → DatasetVersion → QueryPlan → chart node → page
```

- A `Dataset` belongs to the workspace; projects reference it through `ProjectDatasetLink`.
- Every import produces an immutable `DatasetVersion`. Refreshing creates a new version.
- Core sources: local files (CSV / Excel / JSON), pasted text, composite datasets (SQL over other
  versions), database connections (PostgreSQL, MySQL, SQLite), generic MCP servers and HTTP APIs
  (a REST endpoint whose JSON becomes a table).
  Plugins can add more (§7).
- Metadata is in SQLite, analytical data in Parquet, queries run in DuckDB.
- Pages hold text, image, divider, group and chart nodes. A chart node stores a chart spec;
  its data comes from a `QueryPlan` that Rust validates and turns into SQL.
- The workspace is a folder, and the files in it are the source of truth (§8).

Stack: React 18, TypeScript, Vite, TanStack Query for server data, Zustand for client state,
Base UI for floating layers, Monaco for SQL; Tauri 2, Rust, Tokio, reqwest, rusqlite, DuckDB.
The agent loop uses `pi-agent-core` and `pi-ai`.

## 2. Layout and dependency direction

### 2.1 Directories

```text
src/
├── app/          composition: main / App / router / providers / boot state
├── components/
│   ├── layout/   the one shell: AppShell → WorkspaceShell, page context and action slots
│   ├── controls/ design-system primitives (Button, IconButton, Switch, Select, Input, Tabs …)
│   ├── states/   empty / error / loading / skeleton
│   ├── modals/   DialogLayer, Modal, ConfirmDialog
│   └── …         notifications, quality badges, icons
├── features/     domain slices: datasets, import, modeling, settings, tasks, templates
├── products/     sub-products: canvas (page editor), agent (assistant)
├── lib/          core logic: invoke + *Api adapters, query keys, page editor, ai, editor
├── store/        cross-feature Zustand state
├── hooks/        shared behavior (no UI assembly)
├── contracts/    cross-product types and ports
├── connectors/   default connector entry (registers nothing)
└── styles/       tokens, global sheets, style contract tests
src-tauri/src/
├── commands/     Tauri commands: validate DTOs, then delegate
├── services/     business logic
├── repo/         SQLite access
├── domain/       DTOs and domain types
└── db/           connection setup and migrations
```

Directory names are layer names. Do not add `src/ui`, `src/core`, `src/shell` or `src/pages`:
a second home for the same layer means a second copy of the same thing.

### 2.2 Who may import whom

| From | May depend on | Must not |
| --- | --- | --- |
| `app` | `components/layout`, `features/*/index`, `products/*/{index,manifest,entry}`, `contracts`, `lib`, `store` | reach into feature or product internals |
| `components/layout` | `components/{controls,states,modals,icons}`, `lib`, `store` | `features`, `products` (the app injects them through props and slots) |
| `features/x` | `components/controls`, `components/states`, `lib`, `store`, `hooks`, `contracts`; other features only through their `index.ts` | `app`, shell internals, `products` |
| `products/x` | its own files, `components/controls`, `lib`, `store`, `contracts` | `app`, `features`, other products |
| `components/controls` | React and pure functions in `lib` | layout, features, products, app |
| `lib`, `store`, `hooks` | core and third-party code | any UI |

Runtime import cycles must be zero (`import type` does not count). `pnpm arch` checks all of this.

### 2.3 Where new code goes

| You are adding | Put it in | Constraint |
| --- | --- | --- |
| A page without its own interaction model | `features/<domain>/` | route page ≤200 lines; data in a hook, logic in `lib`; `index.ts` is the public surface; `lazy()` in the router |
| A canvas- or chat-like screen | `products/<name>/` | must pass the sub-product test (§4.4); `manifest` + `index` + `entry`; route-level CSS under `[data-product]` |
| A shared control | `components/controls/` | primitive first, guard second; business code never hand-writes primitive class names |
| A backend call | `lib/<name>Api.ts` → `lib/invoke` | features and components never call `invoke`; errors become `AppInvokeError` |
| Server data in the UI | a `useQuery` hook | keys only in `lib/queryKeys.ts`; mutations invalidate by scope; no copies in stores |
| Cross-feature client state | `store/` | single-feature state stays in the feature |
| Pure logic | `lib/` | no DOM; testable decisions do not live in components |
| Styles | the CSS of the same domain | tokens only; one BEM block per file; inside the right `@layer` (§5.5) |

### 2.4 Three SOPs

There is one way to add each of these. All three end with the PR checklist
(`.github/pull_request_template.md`) and, if you add a guard, a row in the guard table (§9).

**Add a token**
1. Check the scales in §5 first; reuse an existing step if one fits.
2. Add it to `src/styles/tokens.css` with both light and dark values.
3. Update the lookup table in §5 of this guide.
4. Run `pnpm guards`; `lint:css`, `subProductTokens` and `cssSyntax` must pass.
5. Replace literals at the call sites; regenerate the gallery with `pnpm tokens`.

**Add a primitive**
1. Add it to the primitive list in §5.3.
2. Implement it in `components/controls/`: it composes class names and does not change default behavior.
3. Add a guard, check that breaking the rule turns it red, and list it in §9.
4. Migrate call sites one by one and shrink the allow-list in `primitives.test.ts`.
5. Run `pnpm guards` and `pnpm verify`.

**Add a page**
1. Decide `features/` or `products/` with the table in §2.3.
2. Keep the route page under 200 lines: data in hooks, transforms in `lib`, rendering in children.
3. Register it with `lazy()` in the router; the page does not import the shell.
4. Put styles in the domain CSS, tokens only.
5. Run `pnpm guards`; pages on the main path also get an `e2e` case.

### 2.5 Size limits

| Object | Limit | Guard |
| --- | --- | --- |
| Route page | 200 lines, no exceptions | `src/pageWiring.test.ts` |
| New source file | 400 lines; old files over it are in a baseline that may only shrink | `src/structure.test.ts` |
| Function | 600 lines and up is a giant function; the listed ones may only shrink | `src/functionSize.test.ts` |
| Test file | 1000 lines | `src/testFileSize.test.ts` |

Do not add code to a baselined file or function; extract first. When a baseline entry shrinks,
lower its cap in the same change.

## 3. Hard rules

Each rule has one line of reason. A change that breaks one needs an explicit decision, not a workaround.

- **Secrets never reach the webview.** Tokens live in `services/keychain.rs` (AES-256-GCM file,
  master key in the OS credential store); SQLite keeps only references. The UI gets masked values.
  Reason: anything in the webview can leak through logs, devtools or a compromised page.
- **One secret store.** No second file, no SQLite column, no environment fallback. Reason: two stores drift.
- **Never log tokens, OAuth codes, cookies or sensitive headers**; redact response bodies in errors
  (`error::redact_body`). Reason: logs get pasted into issues.
- **The webview never picks a host for a credential.** It sends an endpoint id and a path; Rust reads
  the base URL from the database and allows only `/v1/messages` (Anthropic) or `/chat/completions`
  (OpenAI-compatible). Reason: otherwise a page could send your key anywhere.
- **IPC goes through `lib/*Api.ts`.** Commands validate DTOs and delegate to services. Reason: one
  place for argument names, error mapping and review.
- **SQL is read-only and enforced in Rust.** Single statement, `sql_guard` checks, read-only
  transactions on external databases, table names limited to the versions the query declares,
  timeouts and row caps. SQL text is never written to the app log. Reason: the frontend is not a trust boundary.
- **HTTP API requests stay on the connection's host.** The connection stores a base URL and the
  auth; an import supplies a relative path that may not leave it (no absolute URLs, `//`, `..` or
  encoded separators, checked again after joining). Redirects are followed only on the same host,
  each request has a timeout and a response size cap, paging has a page cap, and the total row
  count shares the database cap. Header values and tokens are secrets in the keychain and never
  logged; errors carry the status code and a redacted body. These requests are sent as written:
  a `POST` is not read-only, so choose the request yourself. Reason: the credential must not reach
  another host, and a misbehaving API must not exhaust memory.
- **Browser login gets the user's own session and nothing more.** An HTTP API connection can
  authenticate by signing in once in a login window (`services::browser_session`). The window has
  no IPC (no capability matches its `browser-login-` label, and none may contain `remote`;
  `src/app/tauriConfig.test.ts` checks both), no injected script, and no DOM access; its title
  shows the current host, and it only navigates to http(s). Each connection gets its own WebView
  store: a data directory on Windows and Linux, a data store identifier on macOS 14+, and the
  shared store on older macOS, where disconnecting deletes that host's cookies. The cookies are kept
  in memory only, never in the keychain, a log or an error, and are sent per request following RFC
  6265 (domain-match including parent domains, Path, Secure). A login counts once the connection's
  check path returns 2xx JSON. A fetch that gets 401, a redirect to another host or an HTML page
  marks the session expired; the app does not log in again by itself. A custom header may not be
  `Cookie`. Reason: a remote page must not reach the app, and a session must not be stored or sent
  anywhere else.
- **The frontend never submits SQL, with one bounded exception**: a user-authored composite dataset
  is SQL by definition, registered against declared versions only, with the same caps as `QueryPlan`.
- **The UI gets previews, pages and aggregates, never whole datasets.** Reason: memory and IPC cost.
- **Imports are deterministic.** No AI call in an import; the assistant inspects schema, profile and
  samples through bounded tools.
- **Long work is a job** with real progress, cancellation, timeouts, cleanup and structured errors.
- **OAuth callbacks bind to `127.0.0.1`** and validate `state`; file paths are validated; no generic
  scraper and no broad IPC for remote pages. Data comes from JSON APIs only: no HTML parsing and no
  script injection, and browser login is only for obtaining the user's own session.
- **Release builds ship with devtools off** and without a half-configured updater.
- **CSP is still `null`.** This is a known gap, not an oversight: the main window loads no remote
  pages and the bundled frontend is its only origin (login windows load remote pages but get no IPC). Adding a policy needs a pass over Monaco workers and
  inline styles; until then `src/app/tauriConfig.test.ts` requires this note to stay here.

## 4. Shell and pages

### 4.1 One shell, one title

- There is one shell: `AppShell → WorkspaceShell` (sidebar, top bar, content column). The page
  editor is a full-width page inside it, not a second shell.
- One viewport has one top bar, one logo and one `parent / current` title. Page actions go into the
  `usePageActions` slot; pages do not draw their own title bar.
- Width comes from `isFullBleedRoute`: dataset list and detail, the page editor and the
  chat-plus-page split are full width; other pages use the wide column.
- macOS uses the unified toolbar; Windows uses app chrome plus a page context header. Both read the
  same context model (`parent`, `current`, `actions`).

### 4.2 Panels and dividers

- A page uses one panel style: cards (`.pane-root` / `.pane`) or flush splits (`pane-root--flush`).
- Every draggable boundary is `<Splitter/>`. It is the 1px line itself; hover and drag only recolor
  it. Panels next to it draw no border. A fixed seam is `variant="static"`.
- Any press-and-move gesture calls `preventDefault()` on press, `lockDrag()` / `unlockDrag()`
  (`lib/splitterDrag.ts`), and sets `user-select: none` on its surface, so dragging never selects text.

### 4.3 Floating layers

- Menus outside the canvas use `controls/Menu.tsx`; anchored layers use `controls/AnchoredLayer.tsx`;
  modals use `modals/DialogLayer.tsx`. All three wrap Base UI. Do not hand-write `position: fixed`
  overlays, document listeners or Esc handlers.
- Canvas layers mount inside the product root (`[data-product]`), not `body`, so the canvas styles apply.
- The shell imports `Menu` and dialogs lazily; a static import pulls Base UI into the first-screen bundle.
- Tooltips are `data-tooltip="…"`, rendered once by `TooltipLayer`. Do not use the native `title`.

### 4.4 Sub-products

A screen is a sub-product when it has most of: its own interaction model, its own state machine,
its own performance limits, its own testing strategy. Today that is the canvas editor and the agent.

| Layer | A sub-product may | Constraint |
| --- | --- | --- |
| Layout and skeleton | own it | toolbars, columns, canvas geometry |
| Density | choose a step | only existing `--text-*`, `--control-h-*`, `--row-h-*` steps |
| Domain material | define it | `--canvas-*` only |
| Color, type scale, radii, controls, states, motion | **share** | global tokens and `components/controls` |

Product CSS is loaded by the product's route page and scoped under its root. The canvas sheet
`products/canvas/dashboardBuilder.css` lives entirely under `.dash`.

### 4.5 Visibility and motion

- Do not hide UI with CSS alone (`:hover`, `opacity: 0`, `visibility: hidden`). The app's WebView
  can keep stale pixels for layers it stops painting. If something should not show, do not render it,
  and keep a fixed-height empty box so the layout does not jump.
- During a container animation, content follows the container. Do not recompute the canvas zoom on
  every frame; settle it once at the end.
- Respect `prefers-reduced-motion`. Durations: hover 100–120ms, buttons 100ms, popovers 140–180ms,
  dialogs 180–240ms, ease-out.

## 5. Design system

The system font stack, a 4px spacing grid, graded radii, semantic colors, thin separators,
and no decorative shadows. **Write less**: if structure, an icon or position says it, do not add a
sentence. Explanations go into a tooltip on demand. Errors state what failed, not where to click.

### 5.1 Scales

Type (`--text-*` / `--lh-*`):

| Step | Size / line | Use |
| --- | --- | --- |
| caption | 11 / 16 | badges, small labels |
| callout | 12 / 18 | secondary text, tooltips |
| control | 13 / 20 | select triggers, menu rows, list items |
| body | 14 / 22 | default text, buttons, inputs, nav rows |
| card | 16 / 24 | card titles |
| section | 20 / 28 | section titles |
| title | 24 / 32 | page titles |

Weights: 400 / 500 / 600 / 700. At most three text levels per component. Fonts: `--font-sans`
(system UI, PingFang SC for Chinese) and `--font-mono`; never a serif fallback, never bundled SF Pro.

Spacing: `--sp-1` 4, `--sp-2` 8, `--sp-3` 12, `--sp-4` 16, `--sp-5` 20, `--sp-6` 24, `--sp-8` 32,
`--sp-12` 48. Gaps of 3px or less may be literal.

Radii: `--r-xs` 4 (swatches, checkboxes), `--r-sm` 8 (controls ≤30px), `--r-md` 12 (32–56px rows,
buttons, inputs), `--r-lg` 16 (cards, popovers), `--r-xl` 20 (bubbles), `--r-2xl` 28 (panels,
dialogs), `--r-full` (pills, avatars). Elements 30px tall or less never use `--r-md` or above.

Heights: controls `--control-h-sm/md/lg/cta` = 24 / 28 / 32 / 36; rows `--row-h-sm/md/lg` = 30 / 32 / 34.

Layers (`z-index`): `--z-content` 0, `--z-panel` 10, `--z-float` 20, `--z-chrome` 40,
`--z-chrome-menu` 70, `--z-menu` 999, `--z-modal` 1000, `--z-tooltip` 1500, `--z-toast` 2000,
`--z-drag` 9999. Values 1–8 inside one stacking context may be literal; anything from 9 up uses a token.

### 5.2 Color and states

Use semantic tokens only; no color literal outside `tokens.css` (including `rgb()` / `hsl()`).
Groups: surfaces (`--bg-*`), text (`--text-*`), separators (`--separator-*`), accent (`--accent-*`),
status (`--status-*`), chart palette (`--chart-*`), shadows (`--shadow-*`, overlays only),
transition durations (`--dur-*`). Light and dark are defined in pairs.

| State | Background | Text / icon |
| --- | --- | --- |
| Option row hover | `--row-hover` (gray) | unchanged |
| Action row hover | `--accent-soft-hover` | accent |
| Selected | `--accent-soft` | accent; hover never turns it gray |
| Danger hover (✕, delete) | `--error-soft-active` | `--status-error` |
| Pressed | `--bg-pressed` | — |

One accent per viewport. Never stack background, border, bold and an accent bar for one state.
The row owns the color; icons inherit `currentColor`. Panels and cards separate by 1px borders;
shadows belong to overlays only. Focus shows the caret, not a blue ring; keyboard focus uses
`:focus-visible`. Scrollbars are overlay-style and appear only on hover (global, in `tokens.css`).

### 5.3 Primitives

`Button`, `IconButton` (neutral / primary / quiet / danger), `Switch`, `Tabs`, `Badge`, `FieldRow`,
`Select`, `Input`, `NumberField`, `Popover`, `Menu`, `MenuRows`, `ColorPicker`, `CollapsibleSection`,
`Range`, `Splitter`, `Modal`, `ConfirmDialog`, and the `states/*` components. They live only in
`components/controls` and `components/modals`. Business code does not write `className="btn …"`,
`iconbtn`, `role="switch"` or `field-row-label`. Every ✕ and delete control uses the danger variant.

`Button` has `primary` for the main action and `outline` for secondary actions that sit next to a
`Select` (settings rows, cancel and back in forms): the same height, surface, border, radius and
font size as the default `Select`, so a row of controls reads as one set.

Tables share one header contract in `src/styles/tables.css`: each table family only sets
`--table-th-*` variables, in three density steps (compact, default, prose). There are at most seven
families. A plugin's import preview table joins the contract with the `import-preview-table` class.

### 5.4 Inline styles

`style={{}}` holds geometry and runtime data only (sizes, offsets, zoom, progress, indentation).
Colors, font sizes, radii and fonts go through tokens or style sheets. The one exception is
Monaco's `fontFamily`, which must be a plain string; it lives once in `lib/editor/editorSettings.ts`.

### 5.5 Cascade layers

The whole app declares its layer order once, in `src/styles/layers.css`:

```css
@layer base, primitives, layout, pages, products;
```

`layers.css` is the first stylesheet the app imports. Every sheet sits in the layer of its directory:
tokens in `base`; control modules, states, modals and tables in `primitives`; the shell grid in
`layout`; feature sheets in `pages`; product sheets in `products`. A later layer beats an earlier
one regardless of specificity. A rule outside any layer beats all layers, so new sheets must be in one.
When a higher layer overrides a primitive, do not override properties the primitive's states change
(color, background, border color), or restate those states too.

Class names in `*.module.css` are hashed (`btn--tool_m3fa9c1`). Reach them only through `styles.x`;
to position a primitive, pass your own `className`; to find one in code, use a semantic hook
such as `[role='switch']` or `[data-splitter]`. Modules use `localsConvention: 'camelCaseOnly'`, so
`.btn--icon` and `.btn__icon` would collide; keep class names distinct after that conversion.

### 5.6 Style contract: three tiers

Decide the tier before you write or move a style.

| Tier | Test | Today | How |
| --- | --- | --- | --- |
| **Must be global (one copy)** | it outputs variables, or one value must apply to unrelated components | `styles/tokens.css`, `styles/tables.css` | keep it a global import; never a module |
| **Must be a module (travels with its component)** | it serves one component | `Badge`, `CollapsibleSection`, `Switch`, `IconButton`, `Popover`, `Splitter`, `Button` | `import styles from './X.module.css'` |
| **Componentize first, then modularize** | it crosses components but must exist once | the divider, now `<Splitter/>` | only through the component |

Decision order: only variables → global; one component → module; shared but unique → componentize
first; anything else (page grids, shell layout) stays global under §5.5.

When a style moves into a module, guards that read CSS text can go blind. For each moved file,
inject a violation and confirm the guard turns red, move value checks to Stylelint, move geometry
checks to rendered primitives that read the computed style, and run `pnpm style:diff`, which must
report zero differences.

## 6. Agent runtime

The agent loop runs in the webview, because its tools act on the canvas. Credentials stay in Rust.

- **Proxy.** Each model call goes through `ai_proxy_stream`: the webview sends an endpoint id, a
  path and a JSON body; Rust attaches the credential and streams the response back as base64 chunks.
  If a provider-managed endpoint answers 401, Rust asks the provider for a fresh token and retries once.
- **Endpoints.** Two protocols: Anthropic Messages and OpenAI-compatible Chat Completions (covers
  OpenAI, DeepSeek, Ollama, LM Studio, vLLM and similar). The key is optional for local servers.
  "Test" sends one request that must call a tool, because the assistant only works through tools.
- **Modes.** One axis with four steps: `readonly`, `plan`, `approve`, `auto`. Read-only and plan
  give the model only read tools; the write tools are not in its hands at all. Write tools build a
  pure preview first, and in `approve` the user confirms it before anything runs.
- **Tools.** Every tool wraps an existing command and declares its permission and output limits.
  Groups: data (list, inspect, preview, read-only SQL, profile, create and edit datasets), canvas
  (read pages, patch nodes, read and edit charts, page settings), workspace (pages, projects),
  planning (`todo_write`, `ask_user_question`, goal), memory (`remember`, `forget_memory`, `list_memories`).
  Summaries are bounded; anything cut sets `truncated`, anything incomplete sets `quality`.
- **Guards.** At most 40 tool calls per request, 60 seconds per tool, and the same call failing twice
  or the same tool failing three times is blocked with an error the model can read
  (`lib/ai/guards.ts`, `toolTimeout.ts`).
- **Context.** Mode text and the current view are added per request in `transformContext`, never
  stored in the transcript: route, project / page / dataset ids, canvas selection (up to 20 nodes),
  visible fields of the open version (up to 40, from the query cache only), `@` references of the
  latest user message, memories (12 items / 1,600 characters) and the session goal. This step reads
  caches only; it never waits on IPC.
- **Compaction.** When a request is over budget, recent turns stay verbatim and older ones fold into
  a deterministic summary. The transcript itself is never rewritten.
- **Session log.** One append-only JSONL file per session. Record kinds: `hdr`, `msg` (replace from
  item `base` onward; a normal turn is a pure append), `meta` (sparse patch) and `run` (the run
  ledger). Every line carries a monotonic `seq` and a SHA-256; reading stops at the first bad line,
  so a torn tail loses only the last batch. Images are stored once under `attachments/<sha256>.<ext>`.

## 7. Data source plugin interface

Connectors that need configuration or their own wizard are plugins. The core looks them up by id
and never branches on a source name. A plugin that is not installed degrades cleanly: its datasets
still open and query; only creating new ones and its rows in Settings disappear.

### 7.1 Frontend: `lib/connectorRegistry`

Plugins register once, before the first render, from the module behind the `@eidon/connectors`
alias. The default target is `src/connectors/none.ts`, which registers nothing.
`connectors.config.ts` picks the target for Vite and Vitest, and `tsconfig.json` maps the same alias.

```ts
registerImportSource({ id, label, icon, Wizard, wide? })   // entry in the "new dataset" picker
registerSourceRenderer({ kind, label, icon, lineage, usageLabel }) // lineage / usage / list rendering
registerConnectionRow({ id, Row, restoreOnBoot? })         // a connection in Settings → Data
registerConnectionType({ id, label, icon, onAdd, useConnected?, rowId? }) // a cell in Data → + picker
registerEndpointPreset({ id, label, icon, onAdd, useConnected?, rowId? }) // a cell in Models → + picker
registerEndpointExtension({ provider, Extend, restoreOnBoot? }) // adds to a managed endpoint's row
registerAccountLink({ id, label, Row, useStatus?, restoreOnBoot? }) // a linked account in Settings → Account
registerSettingsProvider({ id, Provider })                 // shared state for a plugin's rows
```

- Connections, model endpoints and linked accounts all render as one **identity row**
  (`features/settings/components/IdentityRow.tsx`): icon, name, one line of description, an
  optional value on the right, a status (a dot plus a short word, never color alone), one primary
  action and a `⋯` menu for the rest. A row with `detail` expands in place; one row per list is
  open at a time.
- `Row` is a component that passes an `IdentityRowView` to its `children` (a render prop), so it
  can be lazy-loaded. The plugin supplies the name, description, status, actions and `detail`;
  its state stays in its own `Provider`. Plugin connection rows join the core's connections in the
  same list, after them.
- `Extend` gets the endpoint id and returns an `EndpointExtensionView` (`status`, extra `actions`,
  extra `detail`) for endpoints whose `provider` column matches. An endpoint with a `provider`
  that no plugin extends shows the status "plugin not installed".
- Adding a connection or an endpoint starts with a type picker: a grid of cells (buttons; arrow
  keys move between them) with the core types first (PostgreSQL, MySQL, SQLite, MCP; the two
  protocols and the common service presets) and plugin types after them. A core type opens its
  form with the type already chosen. A plugin type calls `onAdd`, which starts the plugin's own
  flow. When `useConnected()` says a single-instance plugin is already connected, its cell shows
  "connected" and picking it opens and focuses the existing row (`rowId`, defaulting to `id`).
- The core adds a "fill profile" action to a linked account's row when its `useStatus()` gives a
  name that differs from the local profile.

- Wizards receive `ImportWizardProps` (project, target dataset for re-import, callbacks, and an
  optional `initialConnectionId`). A plugin fetches its data with its own commands, writes a
  temporary file, and starts the core file import, so versions, progress, cancellation and lineage
  stay in the core pipeline. Plugin wizards can ignore `initialConnectionId`.
- The import menu (`features/import/useImportSourceEntries.tsx`, shared by the "new dataset" menu
  and the empty-state picker) lists, in order: local file, paste, saved connections (up to six, most
  recently used first, as the backend orders them; the rest under "More connections…", searchable by
  name, type and host), "Add connection…", plugin sources, composite. The connections come from the
  `dataConnections()` query, the same cache Settings uses. Picking a connection selects the source
  `<sourceId>@<connectionId>` (`connectionSource` / `parseImportSource` in `lib/importSources.tsx`),
  and the wizard opens with that connection preselected. Re-import still preselects the connection
  from the source snapshot.
- Wrap registered components with `lazyComponent` (`lib/lazyComponent.tsx`). Registration happens
  before the first frame, and a static import would put the wizard and its dialogs into the
  first-screen bundle (`pnpm size`).
- Plugin query keys stay in the plugin. The core's keys live only in `lib/queryKeys.ts`.

### 7.2 Backend: `services/datasource` and `services/model_provider`

```rust
pub trait DataSourceAdapter: Send + Sync {
    fn kind(&self) -> &'static str;                 // the datasets.source_kind string
    fn prepare_origin(&self, detail: Value) -> Result<PreparedOrigin, AppError>; // validate, then record after import
    fn read_origin(&self, conn: &Connection, dataset_id: &str) -> Result<Option<OriginSnapshot>, AppError>;
}

pub trait ModelProvider: Send + Sync {   // signatures simplified; see the source
    fn id(&self) -> &'static str;                   // the ai_endpoints.provider string
    fn token(&self, ctx, endpoint)    -> BoxFuture<Result<Option<String>, AppError>>;
    fn refresh(&self, ctx, endpoint)  -> BoxFuture<Result<Option<String>, AppError>>; // after a 401
    fn models(&self, ctx, endpoint, token) -> BoxFuture<Result<Option<Vec<EndpointModel>>, AppError>>;
    fn quota(&self, ctx, endpoint)    -> BoxFuture<Result<Option<EndpointQuota>, AppError>>;
}
```

- `AppState.sources` (`DataSourceRegistry`) gates two things only: creating a dataset of that kind,
  and recording its origin snapshot. `SourceKind` is an open string, so the read path never needs the plugin.
- `read_origin` returns the plugin's part of the snapshot. The core passes it to the frontend as
  `origin` (opaque JSON) plus `source_truncated`, and the plugin's renderer interprets it.
- `AppState.model_providers` serves endpoints whose `provider` column is set. Without a provider the
  core reads the manually entered key; with an unknown provider it reports "plugin not installed".
- Long-running plugin tasks register in `AppState.plugin_tasks` so the workspace switch can warn about them.
- Plugin commands follow the same rules as core commands (§3): DTO validation, no secrets in
  responses, `rename_all = "snake_case"`, and an `*Api.ts` adapter on the frontend.

## 8. Storage, backup and recovery

### 8.1 On disk

The **workspace** is a folder (default `~/Eidon/`) that you can copy as a whole. Switching
workspaces restarts the app, because commands read paths fixed at startup.

| Path | Content |
| --- | --- |
| `eidon.workspace.json` | workspace identity (id, name, schema version) |
| `projects/<name>--<id8>/` | `project.json`, `pages/*.page.json`, `sessions/*.session.jsonl`, `assets/` |
| `datasets/<id>/dataset.json`, `<version>/version.json`, `data_*.parquet` | dataset and version metadata, immutable data |
| `sql/`, `sessions/`, `attachments/` | SQL files, global sessions, content-addressed images |
| `.eidon/workspace.db` | workspace metadata and rebuildable indexes (`page_index`, `session_index`) |
| `.eidon/backups/snapshots/` | startup snapshots of the manifest and database, last 7 kept |
| `.eidon/trash/` | deleted projects, pages and sessions, until you empty it |

The **app data directory** (macOS `~/Library/Application Support/Eidon/`, Windows `%APPDATA%\Eidon\`,
Linux `~/.local/share/Eidon/`) holds cross-workspace state: `app.db` (endpoints, local profile,
connections), `config.json` (current and recent workspaces), `secrets.dat` and `icons/` (images
chosen as connection and endpoint icons: PNG, JPEG or WebP only, at most 256 KB).

- Files are the truth. Indexes in the database are caches; `workspace_repair` rebuilds them.
- A page save is an atomic write (temp file + rename) with a `revision`; if the file changed on disk,
  the save returns `CONFLICT` instead of overwriting.
- Dataset reads use the database and fall back to the files only when the database has no datasets.
- Deleting moves things to the workspace trash; emptying it is manual.
- Startup never falls back to another workspace silently: a missing or broken workspace opens a
  native dialog. `workspace_health` reports problems and never fixes data on its own.

### 8.2 Backup and restore

```bash
./scripts/backup-workspace.sh                 # ~/Eidon → ~/Eidon-backups/<timestamp>/
./scripts/backup-workspace.sh /path/to/ws /path/to/backup
```

Both databases use WAL mode. Copying only the main file can give you an old database, so the script
uses SQLite's online backup, copies the folders, and checks `integrity_check`, row counts and Parquet
magic bytes. App data (`app.db`, `config.json`, `secrets.dat`) is not in the script; back it up next
to it with `sqlite3 "file:…/app.db?mode=ro" ".backup '…'"` and a plain copy. Never share `secrets.dat`.

To restore, quit the app, move the current folders aside (do not overwrite), copy the backup back,
and check three things: `PRAGMA integrity_check` is `ok`, the row counts match, and every Parquet file
starts and ends with `PAR1`. "The app opens" is not a successful restore.

## 9. Guards and pre-commit checks

A guard is a test that pins a rule. Every guard must have been shown to turn red when the rule is
broken. If a guard fails, fix the code, not the guard. Ratchets may only shrink.

| Guard | Rule |
| --- | --- |
| `src/structure.test.ts` | layer direction, zero-consumer files, new files ≤400 lines, query keys in one file |
| `src/ipcBoundary.test.ts` | `invoke` only from `lib` adapters |
| `src/pageWiring.test.ts` | route pages ≤200 lines |
| `src/productBoundary.test.ts` | product public surface; the shell does not import products |
| `src/functionSize.test.ts` | giant functions may only shrink |
| `src/testFileSize.test.ts` | test files ≤1000 lines |
| `src/inlineStyleTokens.test.ts` | no visual values in inline styles |
| `src/components/controls/primitives.test.ts` | no hand-built primitives; one field format dialog (`modal--field-format`); dialog shells (`.modal-overlay`, `aria-modal`) only in `DialogLayer`; numbers through `NumberField`; text through `Input`; at most seven table families |
| `src/products/canvas/dashboardBuilder.test.ts` | canvas CSS stays under `.dash`, loads per route, matches the menu baseline |
| `src/products/canvas/workbenchControls.test.ts` | the count of parallel workbench controls is frozen |
| `src/docs/designSystemGuards.test.ts` | this table points at real files; §5.6 stays intact |
| `src/app/resilienceWiring.test.ts` | error boundaries, traps and focus return are wired for real |
| `src/app/tauriConfig.test.ts` | devtools off; no half-configured updater; the CSP gap is recorded in §3 |
| `src/docs/deliveryProcess.test.ts` | the SOPs in §2.4, the PR checklist, and CI running `size` and `e2e` |
| `src/docs/workspaceInvariants.test.ts` | deletes go through the trash, lists reconcile before using indexes, snapshots keep 7, startup does not fall back |
| `src/styles/agentActionsReveal.test.ts` | message action rows are not hidden with CSS; they are not rendered |
| `src/styles/agentWindow.test.ts` | the assistant is non-modal: only modals dim the page |
| `src/styles/analysis.scroll.test.ts` | result areas scroll inside themselves |
| `src/styles/blockOwnership.test.ts` | one BEM block per file |
| `src/styles/controlHeights.test.ts` | four control heights, three row heights |
| `src/styles/createDatasetWizard.test.ts` | the import dialog is flush with its edges; dividers are `Splitter`; shared toolbar buttons |
| `src/styles/credentials.test.ts` | the resource-summary ratio bar keeps its shape |
| `src/styles/cssLayers.test.ts` | every sheet in exactly its layer; `layers.css` first |
| `src/styles/cssModulesContract.test.ts` | module class names are hashed and never referenced by string |
| `src/styles/cssSyntax.test.ts` | balanced braces, no cut property names, no `1var(` slips, no self-referencing custom property (`--x: var(--x)`) |
| `src/styles/datasetList.test.ts` | the dataset list is not wrapped in a card |
| `src/styles/dragGhost.test.ts` | one drag ghost implementation |
| `src/styles/fieldCard.test.ts` | overriding `IconButton` uses a compound selector |
| `src/styles/pageEditor.test.ts` | canvas handle and guide invariants |
| `src/styles/sessionStats.test.ts` | the session stats bar keeps its shape |
| `src/styles/sidebarDsh.test.ts` | sidebar and main view metrics |
| `src/styles/spacingGrid.test.ts` | the 4px grid in the page sheets |
| `src/styles/stateRecipes.test.ts` | hover, selected and icon-inheritance recipes |
| `src/styles/stylelintGate.test.ts` | zero literal colors, shadows, durations and fonts (rules in `stylelint.config.mjs`) |
| `src/styles/subProductTokens.test.ts` | sub-product literals may only decrease |
| `src/styles/tableContract.test.ts` | one table header contract, three densities |
| `src/styles/tokenSemantics.test.ts` | `--row-hover` / `--accent-soft-hover` meanings |
| `src/styles/topbarLayers.test.ts` | pinned top-bar buttons sit above page content |
| `src/styles/turnMenu.test.ts` | the session navigation menu matches the sidebar menu |
| `src/styles/turnRail.test.ts` | the turn rail keeps its shape |
| `src/styles/typography.test.ts` | the type, weight and line-height scales |
| `src/styles/zIndexLayers.test.ts` | the z-index table; local canvas layers may only decrease |

`pnpm arch` (`.dependency-cruiser.cjs`) adds layer direction, zero runtime cycles, product boundaries
and the IPC import rule.

To add a guard: write the test, break the rule once to see it fail, add it to `pnpm guards`, and add
a row here. `src/docs/guardAudit.test.ts` fails if a guard file is missing from this table, listed
twice, or listed but gone.

Before a commit:

```bash
pnpm type-check && pnpm lint      # always
pnpm guards                       # style and architecture guards (fast)
pnpm test                         # all unit tests
pnpm build && pnpm size           # any CSS change needs the build; size keeps the first screen small
pnpm e2e                          # browser smoke tests with mocked Tauri modules
cd src-tauri && cargo clippy --all-targets && cargo test
```

`pnpm verify` runs type-check, lint, Stylelint, `arch`, format check, tests and build in one go.
CI runs the frontend checks on every push; release builds run on tags. Checks that only change
appearance (`pnpm style:diff`) are run by hand, because fonts differ between Linux and macOS.
