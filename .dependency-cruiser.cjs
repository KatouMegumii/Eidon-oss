/**
 * 依赖图守卫（dependency-cruiser，2026-11-02）。
 *
 * **为什么从 vitest 搬过来**（架构评审第 3 条）：原来的 `structure.test.ts` /
 * `runtimeCycles.test.ts` / `ipcBoundary.test.ts` 用 `readFileSync` + 正则扫 import 文本，
 * 有两个代价：① 报错只在 `pnpm guards` 里出现，编辑器里看不见；② 正则要自己维护，
 * 漏了还会"静默通过"。depcruise 走真实模块解析，`pnpm arch` 一条命令、编辑器插件也能接。
 *
 * **规则逐条对应**：下面每条 `name` 后面都写了它原来在哪个测试文件里、原 id 是什么，
 * 所以搬过来不是"重新发明一套标准"，而是**等价替换**。搬完删掉被完整覆盖的旧测试
 *（`runtimeCycles.test.ts` + `structure.test.ts` 的「依赖方向」一组），
 * 剩下的（零消费者 / 文件行数 / `invoke` **调用点** AST 检测 / CSS 与路由加载）
 * 是 depcruise 表达不了的，留在 vitest 里。
 *
 * 口径提醒：
 * - `tsPreCompilationDeps: false` —— `import type` 不算边，跟原运行时环口径一致；
 * - `exclude` 里排掉测试 / testkit：原守卫也只扫生产代码。
 */

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    // ── 层间方向（原 structure.test.ts 的 RULES，10 条）────────────────────
    {
      name: 'core-not-to-ui',
      comment:
        '内核不依赖 UI：lib / store / hooks / context 不许反向 import 页面、组件、路由 —— 否则内核绑死在 UI 上。',
      severity: 'error',
      from: { path: '^src/(lib|store|hooks|context)/' },
      to: { path: '^src/(pages|components|router|app)/' },
    },
    {
      name: 'shell-not-know-features',
      comment:
        '外壳不认识具体功能：components/layout 只能 import UI 件；功能件由 app 层通过 props 注入。',
      severity: 'error',
      from: { path: '^src/components/layout/' },
      to: {
        path: '^src/components/(ai|settings|import|model|page|sql|quality)/',
      },
    },
    {
      name: 'no-import-app-layer',
      comment: 'app 是组装层（main / App / router / providers），组件与功能都不许反向 import 它。',
      severity: 'error',
      from: { path: '^src/(components|features|store|hooks|lib)/' },
      to: { path: '^src/app/' },
    },
    {
      name: 'components-not-to-pages',
      comment: '组件不依赖页面：页面是组合层，依赖它会让"删掉一个页面"变成不可能。',
      severity: 'error',
      from: { path: '^src/components/' },
      to: { path: '^src/pages/' },
    },
    {
      name: 'store-not-to-ui',
      comment: 'store 不依赖组件：全局状态不许知道任何 UI 组件的存在。',
      severity: 'error',
      from: { path: '^src/store/' },
      to: { path: '^src/(components|pages)/' },
    },
    {
      name: 'hooks-not-to-ui',
      comment: 'hooks 不依赖组件：共享 hook 只做行为，不装配 UI。',
      severity: 'error',
      from: { path: '^src/hooks/' },
      to: { path: '^src/(components|pages)/' },
    },
    {
      name: 'shared-components-not-to-features',
      comment:
        '共享组件不依赖功能切片：components/ 被所有功能共用；一旦 import 某个 feature，"删掉那个功能"就不再可能。',
      severity: 'error',
      from: { path: '^src/components/' },
      to: { path: '^src/features/' },
    },
    {
      name: 'primitives-not-to-shell-or-features',
      comment:
        '原语层不依赖外壳与业务：components/controls 是设计系统层，只依赖 react、lib 的纯函数与自身。',
      severity: 'error',
      from: { path: '^src/components/controls/' },
      to: { path: '^src/(features|app)/' },
    },
    {
      name: 'features-use-shell-slots-only',
      comment: 'features 只用外壳的 slots：外壳对外的公共口只有 usePageActions / usePageContext。',
      severity: 'error',
      from: { path: '^src/features/' },
      to: { path: '^src/components/layout/(?!usePageActions|usePageContext)' },
    },
    {
      name: 'features-not-to-shell',
      comment: 'features 不依赖外壳与应用：功能切片由外壳组装，不能反过来依赖外壳。',
      severity: 'error',
      from: { path: '^src/features/' },
      to: { path: '^src/(app|shell)/' },
    },

    // ── 产品边界（原 productBoundary.test.ts 的前三条）───────────────────────
    {
      name: 'shell-and-features-not-to-products',
      comment: '产品只由 app 组装：components / features 不认识 products。',
      severity: 'error',
      from: { path: '^src/(components|features)/' },
      to: { path: '^src/products/' },
    },
    {
      name: 'products-not-to-app-or-features',
      comment: '产品不许 import app 或 features（否则产品不再可独立摘除）。',
      severity: 'error',
      from: { path: '^src/products/' },
      to: { path: '^src/(app|features)/' },
    },
    {
      name: 'product-canvas-not-to-agent',
      comment: '产品之间不互相 import 内部文件（画布 → AI 对话）。新产品接入时补一条同样的规则。',
      severity: 'error',
      from: { path: '^src/products/canvas/' },
      to: { path: '^src/products/agent/' },
    },
    {
      name: 'product-agent-not-to-canvas',
      comment: '产品之间不互相 import 内部文件（AI 对话 → 画布）。',
      severity: 'error',
      from: { path: '^src/products/agent/' },
      to: { path: '^src/products/canvas/' },
    },
    {
      name: 'products-public-surface-only',
      comment: '外部 import 产品只能走 index / manifest / entry，不许深挖内部文件。',
      severity: 'error',
      from: { pathNot: '^src/products/' },
      to: {
        path: '^src/products/[^/]+/.+',
        pathNot: '^src/products/[^/]+/(index|manifest|entry)\\.(ts|tsx)$',
      },
    },

    // ── 插件边界（OS-05）──────────────────────────────────────────────────
    {
      name: 'core-not-to-internal-connectors',
      comment:
        '内核不认识内部连接器：只有 app/registerConnectors 经别名 @eidon/connectors 进 connectors-internal/web，' +
        '别处一律走 lib/connectorRegistry 查表 —— 否则公开版（没有这个目录）编不过。',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/app/registerConnectors\\.ts$' },
      to: { path: '^connectors-internal/' },
    },

    // ── IPC 边界（原 ipcBoundary.test.ts 的 import 部分）────────────────────
    {
      name: 'ipc-only-from-lib',
      comment:
        '只有 lib 的 IPC 适配层可以碰 @tauri-apps/api/core（lib/invoke.ts / lib/*Api.ts / lib/ai/rustFetch.ts）。' +
        '调用点的 AST 检测留在 vitest：depcruise 只看 import，看不出"导入了却拿去调 invoke"。',
      severity: 'error',
      from: { pathNot: '^src/lib/' },
      to: { path: 'node_modules/@tauri-apps/api/core' },
    },

    // ── 运行时环（原 runtimeCycles.test.ts）─────────────────────────────────
    {
      name: 'no-circular',
      comment:
        '生产代码运行时 0 环。`import type` 不算边（tsPreCompilationDeps=false），跟原口径一致。',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
  ],

  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: {
      path: ['\\.test\\.(ts|tsx)$', '\\.testkit\\.(ts|tsx)$', '^src/test-setup', '^dist/'],
    },
    // 关键：类型依赖不进图 —— 否则会冒出一堆假环（原运行时环守卫的同一口径）
    tsPreCompilationDeps: false,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default'],
      extensions: ['.ts', '.tsx', '.js', '.jsx', '.json'],
    },
    reporterOptions: {
      text: { highlightFocused: true },
    },
  },
}
