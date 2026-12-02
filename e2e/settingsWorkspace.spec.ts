import { test, expect, type Page } from '@playwright/test'

/**
 * 设置 → 工作区（2026-11-17，Step 06）。
 *
 * 覆盖 Step 01–05 的**界面接线**：身份 / 自检 / 回收站 / 切换警告 / 最近失效。
 * 后端行为在 Rust 单测里；这里只证明这些面板真的挂在路由上、按钮真的接到命令。
 */

async function open(page: Page, path: string) {
  const pageErrors: string[] = []
  page.on('pageerror', (e) => pageErrors.push(e.message))
  await page.goto(path)
  return pageErrors
}

async function expectClean(page: Page, pageErrors: string[]) {
  const unmocked = await page.evaluate(() => window.__e2eUnmocked ?? [])
  expect(unmocked, '启动路径上出现了没有 fixture 的命令').toEqual([])
  expect(pageErrors, '页面有未捕获异常').toEqual([])
}

test('工作区页：身份、自检、回收站都在', async ({ page }) => {
  const pageErrors = await open(page, '/settings/workspace')

  await expect(page.getByText('测试工作区').first()).toBeVisible()
  await expect(page.getByText('未发现问题')).toBeVisible()
  await expect(page.getByRole('button', { name: '重建页面索引' })).toBeVisible()
  await expect(page.locator('.wst__name').filter({ hasText: '旧项目' })).toBeVisible()
  await expect(page.getByRole('button', { name: '恢复' })).toBeVisible()

  await expectClean(page, pageErrors)
})

test('切换工作区：有任务在跑时把"会中断"说清楚', async ({ page }) => {
  const pageErrors = await open(page, '/settings/workspace?running=1&pick=path')

  await page.getByRole('button', { name: /打开工作区…/ }).click()
  await expect(page.getByText(/2 个导入任务、1 个下载、1 个对话流/)).toBeVisible()
  await page.getByRole('button', { name: '仍要切换' }).click()
  await expect(page.getByText('正在重启…')).toBeVisible()

  await expectClean(page, pageErrors)
})

test('最近工作区失效：标灰并可从记录里移除', async ({ page }) => {
  const pageErrors = await open(page, '/settings/workspace?recent=missing')

  await expect(page.getByText('已移动或不可用')).toBeVisible()
  await page.getByRole('button', { name: '移除这条记录' }).click()
  await expect(page.getByText('已移动或不可用')).toHaveCount(0)

  await expectClean(page, pageErrors)
})

test('自检发现问题：启动 toast + 设置面板列出', async ({ page }) => {
  const pageErrors = await open(page, '/settings/workspace?health=broken')

  await expect(page.getByText('工作区自检发现问题')).toBeVisible()
  await expect(page.getByText('页面文件无法解析（e2e）')).toBeVisible()

  await expectClean(page, pageErrors)
})
