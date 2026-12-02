import { expect, type Page } from '@playwright/test'

/**
 * e2e 共用的两件事：打开页面时开始收 `pageerror`；收尾断言"没有未 mock 的命令 + 没有未捕获异常"。
 * 内核与插件（`connectors-internal/e2e`）的 spec 都用这一份。
 */
export async function open(page: Page, path: string) {
  const pageErrors: string[] = []
  page.on('pageerror', (e) => pageErrors.push(e.message))
  await page.goto(path)
  return pageErrors
}

export async function expectClean(page: Page, pageErrors: string[]) {
  const unmocked = await page.evaluate(() => window.__e2eUnmocked ?? [])
  expect(unmocked, '启动路径上出现了没有 fixture 的命令').toEqual([])
  expect(pageErrors, '页面有未捕获异常').toEqual([])
}
