// 截项目介绍站与 README 用的截图（docs/screenshots/*.png，1440×900 @2x，浅色）。
//
// 先起公开版的浏览器 mock，再跑这个脚本：
//   EIDON_PUBLIC=1 pnpm exec vite --config vite.e2e.config.ts   # 4174
//   node site/capture.mjs [名字…]                               # 不给名字 = 全部
//
// 画面里的数据来自 `e2e/mocks/demo-fixtures.ts`（`?demo=1`），全是虚构的示例。
// 截完关掉 mock 再跑 `pnpm e2e`：两者都用 4174 端口。
import { chromium } from '@playwright/test'
import { fileURLToPath } from 'node:url'

const BASE = process.env.EIDON_MOCK_URL ?? 'http://127.0.0.1:4174'
const OUT = fileURLToPath(new URL('../docs/screenshots/', import.meta.url))

const SQL = [
  'SELECT s.name AS 门店, s.city AS 城市,',
  '  COUNT(*) AS 订单数, SUM(o.amount) AS 销售额,',
  '  ROUND(SUM(o.amount) / COUNT(*), 1) AS 客单价',
  'FROM orders o JOIN stores s ON s.id = o.store_id',
  "WHERE o.created_at >= DATE '2026-11-01'",
  'GROUP BY 1, 2',
  'ORDER BY 销售额 DESC',
].join('\n')

const settle = (page, ms = 900) => page.waitForTimeout(ms)

async function open(page, path) {
  await page.goto(`${BASE}${path}${path.includes('?') ? '&' : '?'}demo=1`)
  await page.waitForLoadState('networkidle')
  await settle(page, 1500)
}

/** 把对话里收起的过程组都展开，再滚回顶部。 */
async function expandTranscript(page) {
  for (const selector of ['button.turn-process', 'button.step-process']) {
    for (const button of await page.locator(selector).all()) await button.click()
    await settle(page, 300)
  }
  await page.locator('.agent__body').evaluate((el) => (el.scrollTop = 0))
  await settle(page, 400)
}

/** 设置页的一块（用量 / 账户 / 模型 / 数据）。 */
const block = (page, title) =>
  page
    .locator('.settings-block')
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) })

/** 把设置页的某一块滚到顶上（用量在最上面，模型与数据在它下面）。 */
async function scrollToBlock(page, title) {
  await block(page, title).evaluate((el) => {
    el.scrollIntoView({ block: 'start' })
    // 停在顶栏下面留一点空，上一块的底边藏到顶栏后面（不露半行）
    const bar = document.querySelector('[role="banner"]')?.getBoundingClientRect().bottom ?? 0
    let scroller = el.parentElement
    while (scroller && scroller.scrollHeight <= scroller.clientHeight)
      scroller = scroller.parentElement
    if (scroller) scroller.scrollTop += el.getBoundingClientRect().top - bar - 24
  })
  await settle(page, 500)
}

/** 截一块区域（几个元素的外接框加边距），不是整屏。`selectors` 也可以是 Locator。 */
async function clipOf(page, selectors, pad = 32) {
  const boxes = []
  for (const s of selectors) {
    const box = await (typeof s === 'string' ? page.locator(s) : s).first().boundingBox()
    if (box) boxes.push(box)
  }
  const x = Math.max(0, Math.min(...boxes.map((b) => b.x)) - pad)
  const y = Math.max(0, Math.min(...boxes.map((b) => b.y)) - pad)
  const right = Math.min(1440, Math.max(...boxes.map((b) => b.x + b.width)) + pad)
  const bottom = Math.min(900, Math.max(...boxes.map((b) => b.y + b.height)) + pad)
  return { x, y, width: right - x, height: bottom - y }
}

const SHOTS = {
  'chat-and-page': async (page) => {
    await open(page, '/chat/s1/canvas/p1/pg1')
  },
  import: async (page) => {
    await open(page, '/datasets')
    await page.getByRole('button', { name: '新建数据集' }).click()
    await settle(page)
    // 列表右上角那一块：数据集表格 + 来源菜单（文件、粘贴、SQL、HTTP、复合、添加连接）
    const menu = await page.locator('.import-source-menu__panel').boundingBox()
    return { clip: { x: 282, y: 0, width: 1158, height: Math.min(900, menu.y + menu.height + 32) } }
  },
  'import-database': async (page) => {
    await open(page, '/datasets')
    await page.getByRole('button', { name: '新建数据集' }).click()
    await settle(page, 400)
    // 按方式：SQL 查询 → 数据库；向导里已预选最近用过的数据库连接
    await page.getByRole('menuitem', { name: 'SQL 查询' }).click()
    await settle(page, 300)
    await page.getByRole('menuitem', { name: '数据库' }).click()
    await settle(page, 1500)
    // 走剪贴板粘贴：逐行输入会被 Monaco 的自动缩进叠成阶梯
    await page.evaluate((text) => navigator.clipboard.writeText(text), SQL)
    await page.locator('.monaco-editor').first().click()
    await page.keyboard.press('ControlOrMeta+V')
    await page.getByRole('button', { name: '运行' }).click()
    await settle(page, 1200)
  },
  dataset: async (page) => {
    await open(page, '/datasets/d1')
  },
  chat: async (page) => {
    await open(page, '/chat/s1')
    await expandTranscript(page)
  },
  modes: async (page) => {
    await open(page, '/chat/s1')
    await page.locator('button.agent__picker-trigger').first().click()
    await settle(page, 600)
    return { clip: await clipOf(page, ['[role="menu"]', '.agent__composer, .agent__send'], 40) }
  },
  'page-editor': async (page) => {
    await open(page, '/projects/p1/canvas/pg1')
    // 选中「各城市销售额」，右栏切到图层：选区、图层与组件树一屏看全
    await page.mouse.click(360, 420)
    await settle(page, 400)
    await page.getByRole('tab', { name: '图层' }).click()
    await settle(page, 600)
  },
  models: async (page) => {
    // 用量已拆到独立页；窗口高一点，账户、模型与数据三块一屏看全
    await page.setViewportSize({ width: 1440, height: 1010 })
    await open(page, '/settings/stats')
    await scrollToBlock(page, '账户')
  },
  // 下面两张只截卡片那一块（介绍站的三项能力用）；README 用的是整屏的 models
  workspace: async (page) => {
    await open(page, '/settings/workspace')
    return { clip: { x: 485, y: 62, width: 752, height: 470 } }
  },
  connections: async (page) => {
    await open(page, '/settings/stats')
    await scrollToBlock(page, '模型')
    return { clip: await clipOf(page, [block(page, '模型'), block(page, '数据')], 24) }
  },
}

const wanted = process.argv.slice(2)
const names = wanted.length ? wanted : Object.keys(SHOTS)
const browser = await chromium.launch(process.env.CI ? {} : { channel: 'chrome' })
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: 'light',
  reducedMotion: 'reduce',
  permissions: ['clipboard-read', 'clipboard-write'],
})
for (const name of names) {
  const shot = SHOTS[name]
  if (!shot) throw new Error(`没有这张截图：${name}`)
  const page = await context.newPage()
  const opts = (await shot(page)) ?? {}
  await page.screenshot({ path: `${OUT}${name}.png`, ...opts })
  await page.close()
  console.log(`✓ ${name}.png`)
}
await browser.close()
