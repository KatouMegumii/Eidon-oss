import { test, expect } from '@playwright/test'

/**
 * 侧栏「会话行」的行内两枚按钮（用户 2026-11-06 连报三次"点不动"）。
 *
 * 为什么要在**真浏览器**里跑：jsdom 里 `userEvent.click` 一次就把 pointerdown / pointerup /
 * click 同步刷完，把"事件顺序 / `currentTarget` 被置空 / 手势残留"这类问题全掩盖了 ——
 * 上面几条 bug 在单测里全是绿的。这条用例只用真实鼠标事件，走的是 Chrome 的真实派发顺序。
 */
test('会话行：hover 出置顶 / ⋯，两个都能点', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', (e) => pageErrors.push(e.message))

  await page.goto('/datasets')

  // 项目树里那段会话（fixture 由 mock 提供）
  const row = page.locator('.ws-tree-session-row', { hasText: '侧栏里的会话' })
  await expect(row).toBeVisible()

  // hover 才露出按钮（CSS 收成 0 宽，鼠标划过整行时展开）
  await row.hover()

  // ⋯ 打开菜单
  await row.getByRole('button', { name: '对话操作' }).click()
  await expect(page.getByRole('menuitem', { name: '分叉会话' })).toBeVisible()
  // 归档已经挪成行内按钮（用户 2026-11-06），菜单里不许再留一份
  await expect(page.getByRole('menuitem', { name: /归档/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menuitem', { name: '分叉会话' })).toHaveCount(0)

  // 文字的**光学**位置：中文墨迹比 line-box 中心低 ~0.75px，这里整体上提 1px 之后，
  // 文字盒的中心必须落在行中心**之上**（不提就正好等于行中心，用户 2026-11-06："感觉有点偏下"）。
  {
    const rowBox = (await row.boundingBox())!
    const labelBox = (await row.locator('.ws-tree-page-label').boundingBox())!
    expect(labelBox.y + labelBox.height / 2, '行文字要略高于行中心（墨迹才在中间）').toBeLessThan(
      rowBox.y + rowBox.height / 2,
    )
  }

  // 置顶：写完重新拉列表，行上的按钮翻成「取消置顶」（= 界面真的跟着变了）
  await row.hover()

  /**
   * 「N 天前」的**右缘**。量之前先把鼠标挪开：hover 时时间被 CSS 收成 `display:none`。
   * 用户 2026-11-06："这个置顶放在 xx 天前的左边吧，现在这样不对齐了" ——
   * pin 在时间右边会把这一行的时间整体顶左 24px，所以置顶前后这个值不许变。
   */
  const timeRight = async () => {
    await page.mouse.move(1180, 760)
    const box = await row.locator('.ws-tree-session-time').boundingBox()
    expect(box, '时间应当可见（鼠标已离开这一行）').not.toBeNull()
    return box!.x + box!.width
  }
  const rightBefore = await timeRight()
  // 「N 天前」贴着行右缘（只差一个行距）—— 跟行末按钮同一根右缘（用户 2026-11-06）
  {
    const rowBox = (await row.boundingBox())!
    expect(
      rowBox.x + rowBox.width - rightBefore,
      '时间要和按钮位置右对齐，不是缩在 12px 内边距里',
    ).toBeLessThanOrEqual(8.5)
  }
  const leftBefore = (await row.locator('.ws-tree-session-main').boundingBox())!.x

  await row.hover()
  await row.getByRole('button', { name: '置顶' }).click()
  await expect(row.getByRole('button', { name: '取消置顶' })).toBeVisible()

  // 量的同时把鼠标挪开（hover 时 pin 与时间一起让位给按钮）
  const rightPinned = await timeRight()
  await expect(row.locator('.ws-tree-pinned')).toBeVisible()
  expect(rightPinned, '置顶（多出那枚 pin）不许把时间顶左').toBeCloseTo(rightBefore, 1)

  // pin 进**行首那一格图标位**：标题不被顶开，且和项目行的文件夹图标同一条竖线
  const leftPinned = (await row.locator('.ws-tree-session-main').boundingBox())!.x
  expect(leftPinned, 'pin 不许把标题往右顶').toBeCloseTo(leftBefore, 1)
  const pinBox = (await row.locator('.ws-tree-pinned').boundingBox())!
  const markerIconBox = (await row.locator('.ws-tree-pinned svg').boundingBox())!
  expect(pinBox.x + pinBox.width, 'pin 在标题左边').toBeLessThanOrEqual(leftPinned)
  const folderBox = (await page.locator('.ws-tree-folder').first().boundingBox())!
  expect(
    pinBox.x + pinBox.width / 2,
    'pin 应该落在项目行文件夹图标那一列（同一个中心）',
  ).toBeCloseTo(folderBox.x + folderBox.width / 2, 0)

  // hover 时那格从「标记」换成「取消置顶」按钮：同一列、同一位置，标题不许横跳
  await row.hover()
  await expect(row.locator('.ws-tree-pinned')).toBeHidden()
  const pinBtn = row.getByRole('button', { name: '取消置顶' })
  await expect(pinBtn).toBeVisible()
  const pinBtnBox = (await pinBtn.boundingBox())!
  expect(pinBtnBox.x + pinBtnBox.width / 2, '按钮要落回标记那一格').toBeCloseTo(
    pinBox.x + pinBox.width / 2,
    0,
  )
  expect(pinBtnBox.x, '按钮在标题左边').toBeLessThan(leftPinned)
  // 换的只是图标：**尺寸一样、位置重合**（用户 2026-11-06："标识和按钮大小不一样"）
  const buttonIconBox = (await pinBtn.locator('svg').boundingBox())!
  expect(buttonIconBox.width, '两枚图标同宽').toBeCloseTo(markerIconBox.width, 0)
  expect(buttonIconBox.height, '两枚图标同高').toBeCloseTo(markerIconBox.height, 0)
  expect(buttonIconBox.x, '图标左右不位移').toBeCloseTo(markerIconBox.x, 0)
  expect(buttonIconBox.y, '图标上下不位移').toBeCloseTo(markerIconBox.y, 0)
  expect(
    (await row.locator('.ws-tree-session-main').boundingBox())!.x,
    'hover 在那一格换按钮时标题不许横跳',
  ).toBeCloseTo(leftPinned, 1)

  // 归档是 ⋯ 左边的行内按钮：同宽、同风格，间距 2px（用户 2026-11-06："大小、间隔和现有的一致"）
  const archiveBtn = row.getByRole('button', { name: '归档会话' })
  const moreBtn = row.getByRole('button', { name: '对话操作' })
  await expect(archiveBtn).toBeVisible()
  const archiveBox = (await archiveBtn.boundingBox())!
  const moreBox = (await moreBtn.boundingBox())!
  expect(archiveBox.width, '和 ⋯ 同宽').toBeCloseTo(moreBox.width, 0)
  expect(archiveBox.height, '和 ⋯ 同高').toBeCloseTo(moreBox.height, 0)
  expect(moreBox.x - (archiveBox.x + archiveBox.width), '两枚按钮行距 2px').toBeCloseTo(2, 0)
  expect(archiveBox.x, '归档在 ⋯ 左边').toBeLessThan(moreBox.x)

  // 行末两枚按钮要和**项目行**那两枚落在同一条竖线上（用户 2026-11-06："这俩地方的 icon
  // 布局不一样、没垂直对齐；按项目那个来，它和最顶上的对齐了"）：
  // 项目行右侧不留内边距，会话行原来还留着 12px，于是整组图标左移了一格。
  // 项目行那两枚也要在**它自己 hover 着**的时候量：收起时宽 0，量不到位置
  const proj = page.locator('.ws-tree-project-row').first()
  await proj.hover()
  const projPlus = (await proj.locator('[aria-label="新对话"] svg').boundingBox())!
  const projMore = (await proj.locator('[aria-label="项目操作"] svg').boundingBox())!
  await row.hover()
  expect(moreBox.x + moreBox.width / 2, '⋯ 和项目行的 ⋯ 同一列').toBeCloseTo(
    projMore.x + projMore.width / 2,
    0,
  )
  expect(archiveBox.x + archiveBox.width / 2, '归档和项目行的 ⊕ 同一列').toBeCloseTo(
    projPlus.x + projPlus.width / 2,
    0,
  )

  // 取消置顶同样要能点回去
  await row.hover()
  await row.getByRole('button', { name: '取消置顶' }).click()
  await expect(row.getByRole('button', { name: '置顶' })).toBeVisible()

  // 点归档：这一行从侧栏消失（默认不显示已归档）
  await row.hover()
  await row.getByRole('button', { name: '归档会话' }).click()
  await expect(row).toHaveCount(0)

  const unmocked = await page.evaluate(() => window.__e2eUnmocked ?? [])
  expect(unmocked, '会话行按钮调到了没 fixture 的命令').toEqual([])
  expect(pageErrors, '页面有未捕获异常').toEqual([])
})
