import { test, expect } from '@playwright/test'
import { PANEL_WIDTH_DEFAULT, PANEL_WIDTH_MAX, PANEL_WIDTH_MIN } from '../src/lib/shellLayout'

/**
 * 右侧「产物」栏（用户 2026-11-06："右边给我加一栏……他也是拖动条的，最宽、最窄的
 * 跟左边侧边栏一致"）。
 *
 * 为什么要在真浏览器里跑：拖动条的手感（11px 命中带、指针捕获、方向）在 jsdom 里
 * 根本走不到 —— 那边只能验键盘与 aria。这条用真鼠标拖，顺便量上下限。
 */
test('产物栏：列出页面、拖动改宽（夹在 260–320）、顶栏开关开合', async ({ page }) => {
  await page.goto('/projects/p1')
  const pane = page.locator('.ws-artifacts')
  await expect(pane).toBeVisible()

  // 启动那层还在时会吃掉指针（`boot-splash` 盖住整窗），等它退场再拖
  await expect(page.locator('.boot-splash')).toHaveCount(0)

  // 产物 = 页面（数据集不算），一行一枚
  await expect(pane.locator('.ws-artifacts__title')).toHaveText('页面')
  await expect(pane.getByRole('button', { name: /测试页面/ })).toBeVisible()

  const width = async () => (await pane.boundingBox())!.width
  expect(Math.round(await width())).toBe(PANEL_WIDTH_DEFAULT)

  const bar = page.locator('[data-splitter]').last()
  const drag = async (dx: number) => {
    const b = (await bar.boundingBox())!
    const y = b.y + b.height / 2
    await page.mouse.move(b.x + 0.5, y)
    await page.mouse.down()
    await page.mouse.move(b.x + 0.5 + dx, y, { steps: 8 })
    await page.mouse.up()
    await page.waitForTimeout(80)
  }

  // 往左拖 = 变宽，但停在 320（与左侧栏同一档上限）
  await drag(-200)
  expect(Math.round(await width())).toBe(PANEL_WIDTH_MAX)

  // 往右拖 = 变窄，停在 260（不会像左栏那样拖成收起）
  await drag(400)
  expect(Math.round(await width())).toBe(PANEL_WIDTH_MIN)

  // 展开时：收起键在面板自己的右上角，顶栏不再有展开键（用户 2026-11-06）
  await expect(page.getByRole('button', { name: '显示页面栏' })).toHaveCount(0)
  // 收起要**有动画**（与左栏同一套 WAAPI）：中途必须出现 0 < w < 全宽 的中间值，
  // 不是一刀切。采样在页面里跑，和点击同一帧开始。
  const frames = await page.evaluate(async () => {
    const el = document.querySelector('.ws-artifacts')!
    const rows: number[] = []
    ;(document.querySelector('[aria-label="收起页面栏"]') as HTMLElement).click()
    await new Promise<void>((resolve) => {
      const tick = () => {
        rows.push(el.getBoundingClientRect().width)
        if (rows.length < 40) requestAnimationFrame(tick)
        else resolve()
      }
      requestAnimationFrame(tick)
    })
    return rows
  })
  expect(
    frames.some((w) => w > 0.5 && w < PANEL_WIDTH_DEFAULT - 0.5),
    '收起应当有中间帧',
  ).toBe(true)
  await expect(pane).toBeHidden()

  // 收起时：展开键在顶栏页面动作的右侧（对话页就是「轨迹」右边），点了回来
  await page.getByRole('button', { name: '显示页面栏' }).click()
  await expect(pane).toBeVisible()
  await expect(page.getByRole('button', { name: '显示页面栏' })).toHaveCount(0)
})

/**
 * 对话页没有项目 id（`/chat/:id`），项目由 app 层的 `SessionProjectBridge` 报上来。
 * 这条盯的就是那座桥：会话属于 p1，产物栏里就得是 p1 的页面。
 */
test('对话页：产物栏跟着会话所属的项目走', async ({ page }) => {
  await page.goto('/chat/sb-1')
  const pane = page.locator('.ws-artifacts')
  await expect(pane).toBeVisible()

  // 桥是懒加载的（不能把 agent store 拖进首屏包），等它把项目报上来
  await expect(pane.getByRole('button', { name: /测试页面/ })).toBeVisible({ timeout: 10_000 })
})
