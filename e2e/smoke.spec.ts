import { test, expect } from '@playwright/test'

/**
 * UI 主干冒烟（2026-10-29，交付计划 ④）。
 *
 * 覆盖的是**前端能自证的那一段**：应用起得来 → 侧栏/顶栏渲染 → 数据集列表出数据
 * → 点进去能看到详情。断言里有两条比 UI 本身更重要：
 *
 * 1. `__e2eUnmocked` 必须为空 —— 否则"启动路径新增了一个命令但没造 fixture"会
 *    以页面空白的形式静默过去；
 * 2. 页面不许有未捕获异常（`pageerror`）—— ErrorBoundary 会接住渲染错误，
 *    但"接住了"不等于"没问题"，冒烟里它必须为零。
 */
test('启动 → 数据集列表 → 详情', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', (e) => pageErrors.push(e.message))

  await page.goto('/datasets')

  // 外壳在：侧栏品牌（启动屏也有一份"见微"，所以限定在侧栏里找）
  await expect(page.locator('.ws-sidebar').getByText('见微')).toBeVisible()

  // 列表里有 fixture 那一行（说明 list_all_datasets 的 DTO 被真实渲染了）。
  // 注：这张表是 div 网格 + checkbox，不是 <tr>，所以不能用 role="row"。
  const nameCell = page.getByText('订单明细').first()
  await expect(nameCell).toBeVisible()
  await expect(page.getByText('1.2K 行')).toBeVisible()

  // 点进去：URL 变成详情页，名字还在
  await nameCell.click()
  await expect(page).toHaveURL(/\/datasets\/d1/)
  await expect(page.getByText('订单明细').first()).toBeVisible()

  // 没有未 mock 的命令，也没有未捕获异常
  const unmocked = await page.evaluate(() => window.__e2eUnmocked ?? [])
  expect(unmocked, '启动路径上出现了没有 fixture 的命令').toEqual([])
  expect(pageErrors, '页面有未捕获异常').toEqual([])
})
