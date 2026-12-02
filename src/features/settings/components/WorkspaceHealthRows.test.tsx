import { describe, it, expect, beforeEach, vi } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithQuery } from '../../../test/renderWithQuery.testkit'
import {
  HealthContentRow,
  HealthIssueRows,
  HealthRepairRow,
  HealthResultRow,
} from './WorkspaceHealthRows'
import type { WorkspaceHealth } from '../../../lib/workspaceApi'

/**
 * 自检被拆成两处显示（2026-11-17）：
 *   - 「工作区信息」里：内容 + 检查结果（结论 / 时间 / 重新检查）
 *   - 「工作区管理」里：重建缓存（两个图标按钮）
 * 这里按行单独渲染，钉住"各自该显示什么、按了会调谁"。
 */

const healthy: WorkspaceHealth = {
  root: '/Users/me/Eidon',
  name: '我的工作区',
  schema_version: 1,
  projects: 3,
  pages: 4,
  versions: 5,
  sessions: 11,
  datasets: 6,
  issues: [],
  issues_truncated: false,
  checked_at: Math.floor(Date.now() / 1000) - 5,
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('工作区自检 · 行', () => {
  it('内容：五个计数都在（含可访问名）', () => {
    renderWithQuery(<HealthContentRow health={healthy} />)
    for (const label of ['项目 3', '页面 4', '对话 11', '数据集 6', '版本 5']) {
      expect(screen.getByLabelText(label)).toBeInTheDocument()
    }
  })

  it('检查结果：绿胶囊 + 上次检查时间 + 重新检查', async () => {
    const onRefresh = vi.fn()
    renderWithQuery(
      <HealthResultRow health={healthy} error={null} fetching={false} onRefresh={onRefresh} />,
    )
    expect(screen.getByText('未发现问题')).toBeInTheDocument()
    expect(screen.getByText(/上次检查于/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '重新检查' }))
    expect(onRefresh).toHaveBeenCalled()
  })

  it('检查结果：有问题时写条数，并回显失败原因', () => {
    const issues = Array.from({ length: 8 }, (_, i) => ({
      kind: 'page' as const,
      path: `/p/坏页${i}.page.json`,
      message: `页面文件无法解析（${i}）`,
    }))
    const { unmount } = renderWithQuery(
      <HealthResultRow
        health={{ ...healthy, issues }}
        error={null}
        fetching={false}
        onRefresh={() => {}}
      />,
    )
    expect(screen.getByText('发现 8 个问题')).toBeInTheDocument()
    unmount()

    renderWithQuery(
      <HealthResultRow
        health={undefined}
        error={new Error('数据库打不开')}
        fetching={false}
        onRefresh={() => {}}
      />,
    )
    expect(screen.getByText(/检查失败：数据库打不开/)).toBeInTheDocument()
  })

  it('重建缓存：两个按钮各自传对应 kind', async () => {
    const onRepair = vi.fn()
    renderWithQuery(<HealthRepairRow repairing={null} onRepair={onRepair} />)
    await userEvent.click(screen.getByRole('button', { name: '重建页面索引' }))
    await userEvent.click(screen.getByRole('button', { name: '重建会话索引' }))
    expect(onRepair.mock.calls).toEqual([['page_index'], ['session_index']])
  })

  it('重建中两个按钮都不可点', () => {
    renderWithQuery(<HealthRepairRow repairing="page_index" onRepair={() => {}} />)
    const row = screen
      .getByRole('button', { name: '重建页面索引' })
      .closest('.ap-row') as HTMLElement
    for (const button of within(row).getAllByRole('button')) {
      expect(button).toBeDisabled()
    }
  })
})

describe('工作区自检 · 问题清单', () => {
  it('逐条列出；超过 6 条只给数量', () => {
    const issues = Array.from({ length: 8 }, (_, i) => ({
      kind: 'page' as const,
      path: `/p/坏页${i}.page.json`,
      message: `页面文件无法解析（${i}）`,
    }))
    renderWithQuery(<HealthIssueRows health={{ ...healthy, issues }} />)
    expect(screen.getByRole('list', { name: '工作区问题' })).toBeInTheDocument()
    expect(screen.getAllByText(/页面文件无法解析/)).toHaveLength(6)
    expect(screen.getByText(/还有 2 项没列出来/)).toBeInTheDocument()
  })

  it('没问题时整块不渲染', () => {
    const { container } = renderWithQuery(<HealthIssueRows health={healthy} />)
    expect(container.querySelector('.wsh__issues')).toBeNull()
  })
})
