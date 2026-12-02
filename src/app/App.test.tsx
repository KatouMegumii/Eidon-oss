import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, act, waitFor } from '@testing-library/react'

// Mock the import-job API so the task list can be driven by simulated events.
vi.mock('../lib/importJobApi', () => ({
  importJobApi: {
    listAll: vi.fn().mockResolvedValue([]),
    cancel: vi.fn(),
  },
}))

// 真 <App/> 里页面会走 IPC：jsdom 没有 Tauri，`invoke` 用 fetch + AbortSignal，
// 会抛 "Expected signal to be an instance of AbortSignal"。直接让 IPC 失败，
// 页面走自己的错误态（这正是我们要的：崩溃的只能是数据，不应该是缺 provider）。
// Tauri 事件：jsdom 里没有 Tauri。记下 App 订阅的监听器，用例里直接"发事件"。
const handlers: Record<string, (ev: { payload: unknown }) => void> = {}
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((event: string, cb: (ev: { payload: unknown }) => void) => {
    handlers[event] = cb
    return Promise.resolve(() => {})
  }),
}))

import { importJobApi, type ImportJobWithDataset } from '../lib/importJobApi'
import { queryClient } from '../lib/queryClient'
import { queryKeys } from '../lib/queryKeys'

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19)

/** 本次应用打开后启动、还在跑的任务（任务列表里拉回来的就是它）。 */
const running = (id: string, dataset_name: string): ImportJobWithDataset => ({
  id,
  dataset_id: 'd1',
  version_id: 'v1',
  source_kind: 'file',
  status: 'running',
  progress: 60,
  current_step: '写入 Parquet',
  rows_processed: 480,
  total_rows: 1200,
  error_code: null,
  error_message: null,
  created_at: now(),
  started_at: now(),
  finished_at: null,
  cancelled_at: null,
  dataset_name,
})

beforeEach(() => {
  vi.clearAllMocks()
  queryClient.clear()
})

/**
 * 挂上整个 App，等任务列表拉回来、事件订阅挂好。
 *
 * **传工厂，不要传现成的数组**（2026-11-05 修 flake）。`IMPORT_SESSION_START` 在
 * `lib/importJobs` 首次被 import 时取值、精度到秒；`running()` 的 `created_at` 也是秒级。
 * 若在 `await import('./App')` **之前**造好 fixture，两者可能落在相邻两秒，
 * 任务被判成"上次打开时的历史任务"，`NotificationBridge` 按设计不弹 toast ——
 * 用例就随机挂在"找不到 导入完成"（实测 12 次挂 4 次）。工厂在 import 之后执行，
 * `created_at` 必然 ≥ session start，这个边界不存在。
 */
async function renderApp(makeJobs: () => ImportJobWithDataset[]) {
  const App = (await import('./App')).default
  const jobs = makeJobs()
  vi.mocked(importJobApi.listAll).mockResolvedValue(jobs)
  render(<App />)
  await waitFor(() => expect(handlers['import-job://terminal']).toBeDefined())
  await waitFor(() => expect(queryClient.getQueryData(queryKeys.importJobs())).toEqual(jobs), {
    timeout: 8000,
  })
}

/**
 * 任务完成/失败通知必须跨页面弹出（不在任务中心页也弹）。
 * 模拟 Tauri 终态事件 → 写回任务列表缓存 → App 级 toast 出现。
 */
describe('App — cross-page task notifications', () => {
  // 这两个用例会 import 整个 App 并渲染全量路由，满负载下超过 vitest 默认的 5s
  // 用例超时（不是产品慢，是 jsdom + 并行跑）。显式给它们更长的时间上限。
  it('shows a toast when a job completes, on any route', { timeout: 30000 }, async () => {
    await renderApp(() => [running('j_new', '销售明细')])

    act(() => {
      handlers['import-job://terminal']({
        payload: {
          job_id: 'j_new',
          status: 'completed',
          error_code: null,
          error_message: null,
          rows_processed: 1200,
        },
      })
    })

    // 3 秒是上限，不是"等它慢"：事件写回缓存后 toast 在同一轮 effect 里就该出现。
    // 之前写 8000 是在盖 fixture 的时间戳竞态（见 renderApp 注释），不是真的慢。
    await waitFor(() => expect(screen.getByText('导入完成')).toBeInTheDocument(), {
      timeout: 3000,
    })
    expect(screen.getByText(/销售明细 已就绪/)).toBeInTheDocument()
  })

  it('shows a toast when a job fails', { timeout: 30000 }, async () => {
    await renderApp(() => [running('j_fail', '经营数据')])

    act(() => {
      handlers['import-job://terminal']({
        payload: {
          job_id: 'j_fail',
          status: 'failed',
          error_code: 'IMPORT_ERROR',
          error_message: '表头行超出范围',
          rows_processed: 480,
        },
      })
    })

    await waitFor(() => expect(screen.getByText('导入失败')).toBeInTheDocument(), {
      timeout: 3000,
    })
    expect(screen.getByText('表头行超出范围')).toBeInTheDocument()
  })
})
