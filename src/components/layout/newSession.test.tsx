import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { ThemeProvider } from '../../context/ThemeContext'

vi.mock('../../lib/projectApi', () => ({
  projectApi: { list: vi.fn().mockResolvedValue([]), create: vi.fn(), open: vi.fn() },
}))

vi.mock('../../lib/datasetApi', () => ({
  datasetApi: { list: vi.fn().mockResolvedValue([]), create: vi.fn() },
}))

import { AppShell } from './AppShell'
import { renderWithQuery } from '../../test/renderWithQuery.testkit'

/**
 * 侧栏顶部那枚「新会话」（用户 2026-11-06："点这个新会话怎么没反应"）。
 *
 * 它只做一件事：导航到 `/chat` 并带上"开一段新的"意图 —— 清空 / 继承项目与模型
 * 由对话页按这个意图做（顺序确定）。当天真机上它什么都没做：外壳用了
 * `newSessionIntent` 却没从 `lib/routeUtils` 引入（调用时 ReferenceError），
 * 事件处理器里的异常不会冒到界面，看起来就是"按钮死了"。
 *
 * 断言落在**真的导航了**、且**意图带上了**，而不是"调了某个函数"。
 */
function LocationProbe() {
  const loc = useLocation()
  return <div data-testid="state">{JSON.stringify(loc.state ?? null)}</div>
}

const renderAt = (path: string) =>
  renderWithQuery(
    <ThemeProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/tasks" element={<div data-testid="page" />} />
            <Route path="/chat" element={<LocationProbe />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  )

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('侧栏「新会话」', () => {
  it('点它 → 去 /chat 并带上「开一段新的」意图', async () => {
    renderAt('/tasks')

    await userEvent.click(screen.getByRole('button', { name: '新会话' }))

    const state = JSON.parse(screen.getByTestId('state').textContent ?? 'null')
    expect(state?.fresh).toBe(true)
    // 每次点击都是一个新序号：已经在新建会话页时再点也会重新执行
    expect(typeof state?.nonce).toBe('number')
    // 总按钮不带项目 —— 项目由 `clear()` 从上一段继承
    expect(state?.projectId).toBeUndefined()
  })
})
