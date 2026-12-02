import { describe, it, expect, beforeEach, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { render } from '@testing-library/react'
import { ProjectExportAction } from './ProjectExportAction'
import { projectTransferApi } from '../../lib/projectTransferApi'
import { save } from '@tauri-apps/plugin-dialog'

vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn() }))
vi.mock('../../lib/projectTransferApi', () => ({
  projectTransferApi: { exportProject: vi.fn(), importProject: vi.fn() },
}))

const project = {
  id: 'p1',
  name: '经营分析',
  description: '',
  created_at: '2026-01-01 00:00:00',
  updated_at: '2026-01-01 00:00:00',
  last_opened_at: null,
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(save).mockResolvedValue('/tmp/经营分析.eidon-project')
  vi.mocked(projectTransferApi.exportProject).mockResolvedValue({
    path: '/tmp/经营分析.eidon-project',
    bytes: 12 * 1024 * 1024,
    datasets: 2,
    include_data: true,
  })
})

describe('ProjectExportAction', () => {
  it('默认带数据集，选位置后调导出并说清大小', async () => {
    render(<ProjectExportAction project={project} />)
    await userEvent.click(screen.getByRole('button', { name: '导出项目' }))
    const dialog = await screen.findByRole('dialog', { name: '导出项目' })
    expect(dialog).toHaveTextContent('包含数据集')
    await userEvent.click(screen.getByRole('button', { name: '选择位置并导出' }))
    await waitFor(() =>
      expect(projectTransferApi.exportProject).toHaveBeenCalledWith(
        'p1',
        '/tmp/经营分析.eidon-project',
        true,
      ),
    )
  })

  it('可以取消「包含数据集」', async () => {
    render(<ProjectExportAction project={project} />)
    await userEvent.click(screen.getByRole('button', { name: '导出项目' }))
    const dialog = await screen.findByRole('dialog', { name: '导出项目' })
    await userEvent.click(within(dialog).getByRole('switch', { name: '包含数据集' }))
    await userEvent.click(screen.getByRole('button', { name: '选择位置并导出' }))
    await waitFor(() =>
      expect(projectTransferApi.exportProject).toHaveBeenCalledWith(
        'p1',
        '/tmp/经营分析.eidon-project',
        false,
      ),
    )
  })
})
