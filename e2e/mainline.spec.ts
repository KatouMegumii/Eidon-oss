import { test, expect } from '@playwright/test'
import { expectClean, open } from './helpers'

/**
 * 主干页面的浏览器 e2e（2026-10-29，交付计划 ④）。
 *
 * `smoke.spec.ts` 只覆盖"起得来 → 数据集列表 → 详情"这一条最窄的路；
 * 这里补两条**主干**：设置（全局页）与页面编辑器（最重的子产品）。
 *
 * 每条都断言同样的三件事（比 UI 本身更重要）：
 * 1. `__e2eUnmocked` 为空 —— 启动路径新增命令没造 fixture 会以页面空白的形式静默过去；
 * 2. `pageerror` 为空 —— ErrorBoundary 接住了不等于没问题；
 * 3. 页面确实渲染出来了（不是白屏）。
 */

test('设置：主题可切换、无未 mock 命令', async ({ page }) => {
  const pageErrors = await open(page, '/settings')

  await expect(page.getByText('主题', { exact: true })).toBeVisible()

  // 限定在主题卡里点：页面上还有一个「深色代码主题」下拉，按名字找会撞上它。
  const themeCard = (label: string) => page.locator('.ap-theme-card').filter({ hasText: label })

  // 深色：切换要当场生效（`data-theme` 挂在 html 上，不是等刷新）
  await themeCard('深色').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

  await themeCard('浅色').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

  await expectClean(page, pageErrors)
})

test('页面编辑器：挂载工作台、上下文是 项目 / 页面', async ({ page }) => {
  const pageErrors = await open(page, '/projects/p1/canvas/pg1')

  await expect(page.locator('.dash-page')).toBeVisible()
  await expect(page.locator('.stage-viewport')).toBeVisible()

  // 加载成功 ≠ 缺页：`missing` 那一支的提示不能出现
  await expect(page.getByText('这个页面不存在')).toHaveCount(0)

  // 顶栏 context 是「项目名 / 页面名」——一条外壳的接线证据
  await expect(page.getByText('测试项目').first()).toBeVisible()
  await expect(page.getByText('测试页面').first()).toBeVisible()

  await expectClean(page, pageErrors)
})

test('设置默认页：账户 / 模型 / 数据 / 用量 四块', async ({ page }) => {
  const pageErrors = await open(page, '/settings/stats')
  const block = (name: string) =>
    page
      .locator('.settings-block')
      .filter({ has: page.getByRole('heading', { name, exact: true }) })

  await expect(page.getByText('统计与凭证').first()).toBeVisible()
  for (const title of ['账户', '模型', '数据', '用量']) {
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
  }
  // 账户：本机资料一行（首字母头像 + 名字 + 改名）
  await expect(block('账户').getByText('e2e', { exact: true })).toBeVisible()
  await expect(block('账户').getByRole('button', { name: '改名' })).toBeVisible()
  // 模型：用户自建的端点（名字 + 地址）
  await expect(block('模型').getByText('本地 Ollama')).toBeVisible()
  await expect(block('模型').getByText('http://localhost:11434/v1')).toBeVisible()
  // 数据：内核的连接（类型 · 地址），OAuth 没授权的才提一句
  await expect(block('数据').getByText('订单库')).toBeVisible()
  await expect(block('数据').getByText(/MCP · .* · 未授权/)).toBeVisible()
  // 用量：粒度页签在块标题右侧
  for (const label of ['每日', '每周', '累计']) {
    await expect(block('用量').getByRole('tab', { name: label })).toBeVisible()
  }
  // 运行账本 fixture 会在 9 月留下活动格子，且有亮档
  await expect(page.locator('.token__cell').first()).toBeVisible()
  await expect(page.locator('.token__cell--4').first()).toBeVisible()
  // 悬停显示「x月x日用了多少 token」
  await page.locator('.token__cell--4').first().hover()
  await expect(page.getByText('9月21日用了 1.5万 tokens')).toBeVisible()
  // 指到的那一格要放大（不是只有 tooltip 在动）
  expect(
    await page
      .locator('.token__cell--4')
      .first()
      .evaluate((el) => getComputedStyle(el).transform),
  ).not.toBe('none')

  await expectClean(page, pageErrors)
})

test('账户菜单 →「设置」默认落到统计与凭证（不再是外观）', async ({ page }) => {
  const pageErrors = await open(page, '/')

  // 侧栏账户块只读本机资料（OS-05）：没有"未登录"，也没有退出登录
  await expect(page.locator('.ws-sidebar__username')).toHaveText('e2e')
  await page.locator('.ws-sidebar__user').click()
  await expect(page.getByRole('menuitem', { name: '退出登录' })).toHaveCount(0)
  await page.getByText('设置', { exact: true }).click()

  await expect(page).toHaveURL(/\/settings\/stats$/)
  await expect(page.getByRole('heading', { name: '账户', exact: true })).toBeVisible()

  await expectClean(page, pageErrors)
})

test('图表组件：新增条形图 → 右栏选数据集与通道 → 画布出图', async ({ page }) => {
  const pageErrors = await open(page, '/projects/p1/canvas/pg1')
  await expect(page.locator('.dash-page')).toBeVisible()

  // 工具栏「新增组件」→ 分析图表 → 条形图（2026-11-18 起五种画法共用 `analysis`）
  await page.getByRole('button', { name: '新增组件' }).click()
  // 二级菜单跟着 hover 出（`menu-row` 的 mouseenter / mouseleave），点开不算数 ——
  // 所以先 hover 再点条目，别用 click 去展开。
  await page.getByRole('button', { name: '分析图表' }).hover()
  await page.getByRole('button', { name: '条形图' }).click()

  // 建出来还没绑数据：如实说"去右栏选"，不画假图
  const node = page.locator('.canvas .node').last()
  await expect(node).toContainText('去右栏选一个数据集')

  // 右栏「数据」页签：选数据集 → 点分组卡里的字段行开下拉 → 选字段（2026-11-19 第二版：
  // 「行 / 列 / 值 / 筛选」四张分组卡，行 = X 轴、值 = Y 轴）
  await page.getByLabel('数据集').click()
  await page.getByRole('option', { name: /订单明细/ }).click()
  await page.getByRole('button', { name: '选择行字段' }).click()
  await page.locator('.chart-pick__item').filter({ hasText: '订单号' }).click()
  // 选完**不自动收起**（用户 2026-11-20："选完所有字段，下拉框也不要自动关"），Esc 关
  await expect(page.locator('.chart-pick')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.locator('.chart-pick')).toHaveCount(0)
  await page.getByRole('button', { name: '选择值字段' }).click()
  await page.locator('.chart-pick__item').filter({ hasText: '金额' }).click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.chart-pick')).toHaveCount(0)

  // 筛选（2026-11-20 接入）：挑字段 → 落一条条件 → 填值；图照常出
  await page.getByRole('button', { name: '选择筛选字段' }).click()
  await page.locator('.chart-pick__item').filter({ hasText: '渠道' }).click()
  await expect(page.locator('.chart-filter__field')).toHaveText('渠道')
  await page.getByRole('textbox', { name: '筛选取值' }).fill('线上')

  // 自定义指标（2026-11-20）：字段列表底部 → 弹窗（名称 / 计算 / 分组依据）→ 落成 ƒx 字段
  await page.locator('.chart-group[data-channel="values"] .chart-group__head').click()
  await page.getByRole('button', { name: '新建字段' }).click()
  await page.getByRole('dialog', { name: '新建字段' }).waitFor()
  await page.getByRole('button', { name: '来源字段' }).click()
  await page.getByRole('option', { name: '金额' }).click()
  await page.getByRole('button', { name: '分组依据' }).click()
  await page.getByRole('option', { name: '大区' }).click()
  await page.getByRole('textbox', { name: '字段名称' }).fill('区域总额')
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page.locator('.chart-chip__name').filter({ hasText: '区域总额' })).toHaveCount(1)
  await expect(page.locator('.chart-chip__mark').filter({ hasText: 'ƒx' })).toHaveCount(1)

  // 取数回来 → 画的是 SVG（不是空态文案）
  await expect(node.locator('.chart-node__svg')).toBeVisible()
  await expect(node).not.toContainText('去右栏选')

  await expectClean(page, pageErrors)
})

test('图表 Top N：开关关闭不截取，打开后按指定指标 / 分组 / 方向取前 N 行', async ({ page }) => {
  const pageErrors = await open(page, '/projects/p1/canvas/pg1')
  await expect(page.locator('.dash-page')).toBeVisible()

  await page.getByRole('button', { name: '新增组件' }).click()
  await page.getByRole('button', { name: '分析图表' }).hover()
  await page.getByRole('button', { name: '条形图' }).click()
  await page.getByLabel('数据集').click()
  await page.getByRole('option', { name: /订单明细/ }).click()

  // 行两个维度、值两个指标（多维度 / 多度量才有"按谁取前 N"这个问题）
  await page.locator('.chart-group[data-channel="rows"] .chart-group__head').click()
  await page.locator('.chart-pick__item').filter({ hasText: '大区' }).click()
  await page.locator('.chart-pick__item').filter({ hasText: '渠道' }).click()
  await page.keyboard.press('Escape')
  await page.locator('.chart-group[data-channel="values"] .chart-group__head').click()
  await page.locator('.chart-pick__item').filter({ hasText: '金额' }).click()
  await page.locator('.chart-pick__item').filter({ hasText: '毛利' }).click()
  await page.keyboard.press('Escape')

  // 拖动排序（2026-11-20 起是**指针手势**：Tauri 窗口默认开着「拖文件进窗口」，
  // HTML5 拖放会被它截走，浏览器里能拖、App 里一动不动）
  const rowSlots = page.locator('.chart-group[data-channel="rows"] .chart-group__slot')
  const from = await rowSlots.nth(1).locator('.chart-chip__grip').boundingBox()
  const to = await rowSlots.nth(0).boundingBox()
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2 + 4, from.y + from.height / 2 + 10, { steps: 4 })
  await page.mouse.move(to.x + to.width / 2, to.y + 4, { steps: 8 })
  await page.mouse.up()
  await expect(
    page.locator('.chart-group[data-channel="rows"] .chart-chip__name').nth(0),
  ).toHaveText('渠道')

  // 关着：四行都不出现
  const toggle = page.getByRole('switch', { name: '启用 Top N' })
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByLabel('Top N 条数')).toHaveCount(0)

  // 打开：取前 / 排序指标 / 分组维度 / 排序方向
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByLabel('Top N 条数')).toBeVisible()
  await page.getByRole('button', { name: '排序指标' }).click()
  await page.getByRole('option', { name: /毛利 · 合计/ }).click()
  await page.getByRole('button', { name: '分组维度' }).click()
  await page.getByRole('option', { name: '大区' }).click()
  await page.getByRole('group', { name: '排序方向' }).getByRole('button', { name: '正序' }).click()

  // 取数照常出图（rank 下推给后端，前端不拼 SQL）
  await expect(page.locator('.canvas .node').last().locator('.chart-node__svg')).toBeVisible()

  await expectClean(page, pageErrors)
})

test('字段角色：数据集里设成度量 → 图表里就排在度量组（按角色分组，不按类型）', async ({
  page,
}) => {
  const pageErrors = await open(page, '/datasets/d1')
  // 字段栏按角色分组（2026-11-19）：两段标题 + 各自的行
  await expect(page.locator('.dataset-detail-fields__group-title')).toHaveText(['维度', '度量'])
  // 字段编辑器在字段行上双击打开（单击是选中该列）
  await page.locator('.dataset-detail-field__row').filter({ hasText: '金额' }).first().dblclick()
  const dialog = page.locator('.modal--field-format')
  await expect(dialog).toBeVisible()
  // 角色在编辑器顶部，**只有两档**（2026-11-19 用户："用途不要自动这个枚举项"）
  const role = dialog.getByRole('group', { name: '字段角色' })
  await expect(role).toBeVisible()
  await expect(role.getByRole('button')).toHaveText(['维度', '度量'])
  // mock 里「金额」明确设成了度量（不是靠推断），所以这一档是选中的
  await expect(role.getByRole('button', { name: '度量' })).toHaveAttribute('aria-pressed', 'true')
  await role.getByRole('button', { name: '维度' }).click()
  await expect(role.getByRole('button', { name: '维度' })).toHaveAttribute('aria-pressed', 'true')
  await dialog.getByRole('button', { name: '保存' }).click()
  await expect(dialog).toHaveCount(0)

  // 图表这边：客户编号是文本、但角色设成了度量 → 落在度量组，且聚合不给「合计」
  await page.goto('/projects/p1/canvas/pg1', { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: '新增组件' }).click()
  await page.getByRole('button', { name: '分析图表' }).hover()
  await page.getByRole('button', { name: '条形图' }).click()
  await page.getByLabel('数据集').click()
  await page.getByRole('option', { name: /订单明细/ }).click()

  // 「行」那条槽里只有维度：订单号（文本、auto）在，客户编号（文本、设成度量）不在
  // （2026-11-20 起列表里不再写「维度 / 度量」小标题，只靠"列了谁"表达）
  await page.getByRole('button', { name: '选择行字段' }).click()
  await expect(page.locator('.chart-pick__item').filter({ hasText: '订单号' })).toHaveCount(1)
  await expect(page.locator('.chart-pick__item').filter({ hasText: '客户编号' })).toHaveCount(0)
  await page.keyboard.press('Escape')

  // 「值」那条槽里，文本的客户编号在（按角色分组，不按类型）
  await page.getByRole('button', { name: '选择值字段' }).click()
  await expect(page.locator('.chart-pick__item').filter({ hasText: '客户编号' })).toHaveCount(1)
  await page.locator('.chart-pick__item').filter({ hasText: '客户编号' }).click()
  // 选完不自动收起 —— 先关掉再点聚合
  await page.keyboard.press('Escape')
  // 文本列当度量：聚合只有计数 / 去重 / 最小 / 最大（收在那枚下拉里）
  await page.getByRole('button', { name: '值聚合方式：计数' }).click()
  // （选中的那一档尾巴上带一枚勾，所以按前缀比）
  await expect(page.locator('.chart-agg-menu__item')).toHaveText([
    /^计数\s*✓?$/,
    '去重',
    '最小',
    '最大',
  ])

  await expectClean(page, pageErrors)
})
