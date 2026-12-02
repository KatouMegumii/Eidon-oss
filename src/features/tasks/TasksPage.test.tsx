import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { ThemeProvider } from '../../context/ThemeContext'
import { renderWithQuery } from '../../test/renderWithQuery.testkit'
import type { ImportJobWithDataset } from '../../lib/importJobApi'

vi.mock('../../lib/importJobApi', () => ({
  importJobApi: {
    listAll: vi.fn().mockResolvedValue([]),
    cancel: vi.fn(),
  },
}))

import { importJobApi } from '../../lib/importJobApi'
const mockImportJobApi = vi.mocked(importJobApi)

const olderJob: ImportJobWithDataset = {
  id: 'j_old',
  dataset_id: 'd1',
  version_id: 'v1',
  source_kind: 'file',
  status: 'completed',
  progress: 100,
  current_step: null,
  rows_processed: 100,
  total_rows: null,
  error_code: null,
  error_message: null,
  created_at: '2020-01-01 00:00:00',
  started_at: '2020-01-01 00:00:00',
  finished_at: '2020-01-01 00:00:01',
  cancelled_at: null,
  dataset_name: '旧数据',
}

beforeEach(() => {
  vi.clearAllMocks()
  mockImportJobApi.listAll.mockResolvedValue([])
})

/** 本次应用打开之后创建的任务（`IMPORT_SESSION_START` 是模块加载那一刻）。 */
const thisSession = () => new Date().toISOString().replace('T', ' ').slice(0, 19)

async function renderTasks() {
  const TasksPage = (await import('./TasksPage')).default
  const view = renderWithQuery(
    <ThemeProvider>
      <MemoryRouter initialEntries={['/tasks']}>
        <Routes>
          <Route path="/tasks" element={<TasksPage />} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  )
  // 等列表拉回来（"加载中…"消失）。
  // 用 findAll：同时有"最近完成"和"更早的历史"时，`findByText` 会因为命中多个而报错。
  await screen.findAllByText(/历史|最近完成|暂无任务/)
  return view
}

describe('TasksPage (task center)', () => {
  it('shows a hint when only pre-session history exists (no recent jobs)', async () => {
    mockImportJobApi.listAll.mockResolvedValue([olderJob])
    await renderTasks()

    // 只有更早的历史，没有进行中/最近完成 → 出现"还没有最近任务"提示。
    expect(screen.getByText(/还没有最近任务/)).toBeInTheDocument()
    // 更早的历史折叠区仍在。
    expect(screen.getByText(/更早的历史/)).toBeInTheDocument()
  })

  it('does not show the hint when recent jobs exist', async () => {
    mockImportJobApi.listAll.mockResolvedValue([
      { ...olderJob, id: 'j_recent', created_at: thisSession() },
    ])
    await renderTasks()

    expect(screen.queryByText(/还没有最近任务/)).not.toBeInTheDocument()
    expect(screen.getByText(/最近完成/)).toBeInTheDocument()
  })
})

describe('「更早的历史」的默认开合（用户 2026-11-06）', () => {
  const olderDetails = () => document.querySelector('details') as HTMLDetailsElement | null

  it('没有最近任务 → 默认展开（页面上就它一份内容，不该再多一次点击）', async () => {
    mockImportJobApi.listAll.mockResolvedValue([olderJob])
    await renderTasks()
    await waitFor(() => expect(olderDetails()?.open).toBe(true))
  })

  it('有最近任务 → 默认收起', async () => {
    const recent: ImportJobWithDataset = {
      ...olderJob,
      id: 'j_new',
      created_at: thisSession(),
      dataset_name: '新数据',
    }
    mockImportJobApi.listAll.mockResolvedValue([olderJob, recent])
    await renderTasks()
    await waitFor(() => expect(olderDetails()?.open).toBe(false))
  })
})
