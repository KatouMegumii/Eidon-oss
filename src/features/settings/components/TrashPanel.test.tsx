import { describe, it, expect, beforeEach, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithQuery } from '../../../test/renderWithQuery.testkit'
import { TrashPanel } from './TrashPanel'
import { trashApi, type TrashEntryInfo } from '../../../lib/trashApi'

vi.mock('../../../lib/trashApi', () => ({
  trashApi: {
    list: vi.fn(),
    restore: vi.fn(),
    purge: vi.fn(),
    empty: vi.fn(),
  },
}))

const projectEntry: TrashEntryInfo = {
  id: 'e-project',
  kind: 'project',
  name: '经营分析',
  deleted_at: 1_700_000_000,
  origin: '/Users/me/Eidon/projects/经营分析--abcd1234',
  project_id: 'p1',
  project_name: '经营分析',
}

const pageEntry: TrashEntryInfo = {
  id: 'e-page',
  kind: 'page',
  name: '总览',
  deleted_at: 1_700_000_100,
  origin: '/Users/me/Eidon/projects/经营分析--abcd1234/pages/总览--11112222.page.json',
  project_id: 'p1',
  project_name: '经营分析',
}

/** 回收站每次挂载都会重新拉（`refetchOnMount: 'always'`），所以数据由 mock 提供。 */
function renderPanel(entries: TrashEntryInfo[]) {
  vi.mocked(trashApi.list).mockResolvedValue(entries)
  return renderWithQuery(<TrashPanel />)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(trashApi.list).mockResolvedValue([])
  vi.mocked(trashApi.restore).mockResolvedValue({
    kind: 'project',
    name: '经营分析',
    project_id: 'p1',
    dropped_dataset_ids: [],
  })
  vi.mocked(trashApi.purge).mockResolvedValue(true)
  vi.mocked(trashApi.empty).mockResolvedValue(0)
})

describe('TrashPanel', () => {
  it('空回收站给一句空态，不画列表', async () => {
    renderPanel([])
    expect(await screen.findByText('回收站是空的')).toBeInTheDocument()
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('列出项目与页面：名字、类型、项目归属', async () => {
    renderPanel([projectEntry, pageEntry])
    expect(await screen.findByText('经营分析')).toBeInTheDocument()
    expect(screen.getByText('总览')).toBeInTheDocument()
    expect(screen.getByText(/项目 · 经营分析 ·/)).toBeInTheDocument()
    expect(screen.getByText(/页面 · 经营分析 ·/)).toBeInTheDocument()
  })

  it('恢复会调用后端并刷新回收站', async () => {
    renderPanel([projectEntry])
    await userEvent.click(await screen.findByRole('button', { name: '恢复' }))
    await waitFor(() => expect(trashApi.restore).toHaveBeenCalledWith('e-project'))
    await waitFor(() => expect(trashApi.list).toHaveBeenCalled())
  })

  it('彻底删除要二次确认', async () => {
    renderPanel([pageEntry])
    await userEvent.click(await screen.findByRole('button', { name: '彻底删除' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/总览/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: '彻底删除' }))
    await waitFor(() => expect(trashApi.purge).toHaveBeenCalledWith('e-page'))
  })

  it('清空回收站要二次确认', async () => {
    renderPanel([projectEntry, pageEntry])
    await userEvent.click(await screen.findByRole('button', { name: '清空回收站' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/2 条/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: '清空' }))
    await waitFor(() => expect(trashApi.empty).toHaveBeenCalled())
  })
})
