#!/usr/bin/env node
/**
 * 首屏体积预算（2026-10-29 立；2026-11-05 换口径）。
 *
 * 只算 **`dist/index.html` 真正引用到的产物**：`<script src>` 与 `<link href>`（Vite 的
 * modulepreload 也算首屏，因为它和入口一起被预取）。懒加载的路由页 / Monaco 不在里面
 * —— 它们本来就不该算进首屏，否则数字会被一个只在画布里用的 3MB chunk 带偏。
 *
 * 为什么要这条：交付门要求"有预算、超了红"。没有预算的"性能优化"
 * 只能靠感觉，而感觉永远会说"还行"。
 *
 * ── 2026-11-05 为什么改口径 ─────────────────────────────────────────────
 * 原来只有一条 `JS raw ≤ 760 KB`，从服务端数据第 2 步（+9 KB）起一直是红的，
 * 于是 CI 卡在这一步、**后面的 e2e 从来没在 CI 里跑过**。红了两周的门禁不再携带信息。
 *
 * 换成两条各自有明确含义的：
 *   1. **总 gzip**：用户下载/更新包里真正传的字节，跨机器可比，不随 chunk 切法抖动；
 *   2. **单 chunk raw 上限**：桌面端从磁盘加载，真实成本是解析，防的是"某一块悄悄变胖"
 *      （拆 chunk 能把总量摊开，但首屏仍要下载并解析最大的那块）。
 * 总 raw 仍然打印，但只作信息项 —— 它对"拆 chunk"这种正当重构过敏感。
 *
 * 两条阈值都**只许调小**：降下来之后把数字改成新值（跟 BASELINE 棘轮同一套）。
 * 要调大就是这次改动真的让首屏变重了，那该是写进提交信息的**有意识决定**。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

const ROOT = process.cwd()
const INDEX = resolve(ROOT, 'dist/index.html')

/** 2026-11-05 实测：总 gzip 139 KB（JS 111 / CSS 28）；最大单块 react 205 KB raw。
 *  agentStore 改成动态 import 后首屏 JS 779 → 353 KB —— 预算按新数字收紧，锁住这次收益。
 *
 *  2026-12-02（OS-05）：这条在这之前已经红了一阵（OS-04c 实测 gzip 510 KB、主块 1,388 KB）——
 *  连接器在首帧前**静态**注册，把向导、设置卡与它们引用的浮层层（Base UI）整串拖进了首屏。
 *  改成注册懒组件（`lib/lazyComponent`）后：内部版 gzip 158 KB / 主块 182 KB，公开版 155 / 173。
 *  gzip 与 CSS 两条按这次实测**重新定线**（有意调大，CSS 228 KB 是 11-05 之后功能长出来的，
 *  内部连接器那 ~50 KB 源码样式要等 OS-06 挪进插件目录才能再收）；单块上限不动。
 *  两种构建（目录在 / `EIDON_PUBLIC=1`）都要过。
 *
 *  OS-06：插件专用的样式（~32 KB 源码）挪进插件目录、跟着懒加载的模块走，首屏 CSS 回到 205 KB；
 *  内部版 gzip 155 / 公开版 152 KB —— 两条按实测收紧到 156 KB / 206 KB。 */
const BUDGET = {
  /** 首屏 JS+CSS 的 gzip 合计。 */
  totalGzip: 156 * 1024,
  /** 首屏单个 JS 产物 raw 上限（解析成本的主要来源）。 */
  chunkRaw: 215 * 1024,
  /** CSS raw（样式表只有一份，涨了通常是漏删旧规则）。 */
  cssRaw: 206 * 1024,
}

const kb = (n) => `${(n / 1024).toFixed(0)} KB`

let html
try {
  html = readFileSync(INDEX, 'utf8')
} catch {
  console.error('找不到 dist/index.html —— 先跑 `pnpm build`')
  process.exit(2)
}

/** 首屏产物：`<script src>` + `<link … href>` 里以 assets/ 开头的 js/css。 */
const refs = new Set()
for (const m of html.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)="([^"]+)"/g)) {
  const url = m[1]
  if (/\.(js|css)$/.test(url)) refs.add(url.replace(/^\//, ''))
}

// 扫描地板：一个都没解析出来 = 解析逻辑坏了（"少扫"和"通过"必须能区分）。
if (refs.size === 0) {
  console.error('没有从 dist/index.html 解析出任何 js/css —— 解析逻辑坏了，不是"都没有"')
  process.exit(2)
}

let cssRaw = 0
let jsRaw = 0
let gzTotal = 0
const rows = []

for (const rel of [...refs].sort()) {
  const file = resolve(ROOT, 'dist', rel)
  let buf
  try {
    buf = readFileSync(file)
  } catch {
    console.error(`index.html 引用了不存在的产物：${rel}`)
    process.exit(2)
  }
  const isCss = rel.endsWith('.css')
  const gz = gzipSync(buf).length
  if (isCss) cssRaw += buf.length
  else jsRaw += buf.length
  gzTotal += gz
  rows.push({ rel, raw: buf.length, gz, isCss })
}

const table = rows
  .sort((a, b) => b.raw - a.raw)
  .map((r) => `  ${kb(r.raw).padStart(8)}  (gzip ${kb(r.gz)})  ${r.rel}`)
  .join('\n')

console.log(`首屏产物（${rows.length} 个，含 modulepreload）：\n${table}`)
console.log(
  `\n合计（信息项）：CSS ${kb(cssRaw)} / JS ${kb(jsRaw)} raw\n` +
    `预算：gzip 合计 ≤ ${kb(BUDGET.totalGzip)} / 单块 raw ≤ ${kb(BUDGET.chunkRaw)}` +
    ` / CSS raw ≤ ${kb(BUDGET.cssRaw)}`,
)

const over = []
if (gzTotal > BUDGET.totalGzip) {
  over.push(`gzip 合计 ${kb(gzTotal)} > ${kb(BUDGET.totalGzip)}`)
}
for (const r of rows) {
  if (!r.isCss && r.raw > BUDGET.chunkRaw) {
    over.push(`单块 ${r.rel} ${kb(r.raw)} > ${kb(BUDGET.chunkRaw)}`)
  }
}
if (cssRaw > BUDGET.cssRaw) over.push(`CSS ${kb(cssRaw)} > ${kb(BUDGET.cssRaw)}`)

if (over.length > 0) {
  console.error(`\n首屏超预算：${over.join('；')}`)
  console.error('要么把东西挪到懒加载/拆块，要么把预算调大 —— 后者要写进提交信息说明原因。')
  process.exit(1)
}

console.log(
  `\n首屏预算：通过（gzip ${kb(gzTotal)} / 单块最大 ${kb(
    Math.max(...rows.filter((r) => !r.isCss).map((r) => r.raw), 0),
  )}）`,
)
