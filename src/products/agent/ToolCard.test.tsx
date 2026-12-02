/**
 * 工具卡片的**结构化结果**渲染（2026-11-11，表格视图）。
 *
 * 为什么单独一条：这些视图藏在三层折叠后面（轮 → 过程组 → 卡片），
 * 人眼验收要点三次；把它钉成测试，至少"表格确实画得出来"不用靠点。
 */
import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ToolCard } from './ToolCard'
import type { ToolCardView } from '../../lib/ai/transcript'

const card = (over: Partial<ToolCardView> = {}): ToolCardView => ({
  id: 't1',
  name: 'preview_dataset_rows',
  args: {},
  status: 'ok',
  resultText: '{}',
  ...over,
})

const expand = () => {
  fireEvent.click(screen.getByRole('button', { name: /preview_dataset_rows|预览数据行/ }))
}

describe('工具卡片 · 表格结果', () => {
  it('展开后按列渲染网格，提示行说清行数与截断', () => {
    render(
      <ToolCard
        tool={card({
          details: {
            columns: [{ name: 'task_id' }, { name: 'gmv' }],
            rows: [['复购', '407829.5']],
            total_rows: 50,
            truncated: true,
          },
          durationMs: 12,
        })}
      />,
    )

    expand()

    expect(screen.getByText('task_id')).toBeInTheDocument()
    expect(screen.getByText('gmv')).toBeInTheDocument()
    expect(screen.getByText('复购')).toBeInTheDocument()
    expect(screen.getByText(/共 50 行/)).toBeInTheDocument()
    expect(screen.getByText(/只显示前 1 行/)).toBeInTheDocument()
  })

  it('SQL 校验失败：不出网格，但仍把 issues 显示出来（不退回原始 JSON）', () => {
    render(
      <ToolCard
        tool={card({
          name: 'run_readonly_sql',
          details: {
            status: 'invalid',
            columns: [],
            rows: [],
            issues: [{ target: 'sql', code: 'not_defined', message: '表不存在：orders' }],
          },
        })}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /run_readonly_sql|只读查询/ }))
    expect(screen.getByText(/表不存在：orders/)).toBeInTheDocument()
  })

  it('收起时就能读到摘要（不用点开）', () => {
    render(
      <ToolCard
        tool={card({
          name: 'run_readonly_sql',
          details: {
            status: 'succeeded',
            columns: [{ name: 'n' }],
            rows: [['1'], ['2']],
            row_count: 2,
          },
        })}
      />,
    )

    expect(screen.getByText('2 行 × 1 列')).toBeInTheDocument()
  })

  it('数据集清单：收起时读「N 个数据集」，展开后每行有名字与行数', () => {
    render(
      <ToolCard
        tool={card({
          name: 'list_datasets',
          details: {
            total: 1,
            omitted: 0,
            datasets: [
              {
                id: 'ds1',
                name: '订单',
                source_kind: 'file',
                latest_version_num: 1,
                row_count: 1200,
                projects: [],
              },
            ],
          },
        })}
      />,
    )

    expect(screen.getByText('1 个数据集')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /list_datasets|查看数据集/ }))
    expect(screen.getByText('订单')).toBeInTheDocument()
    expect(screen.getByText('1200 行')).toBeInTheDocument()
  })
})

describe('工具卡片 · 清单是记录，不是常驻面板', () => {
  it('收起时一行进度；点开才是清单（常驻那份在输入卡上方的浮窗里）', () => {
    render(
      <ToolCard
        tool={card({
          name: 'todo_write',
          details: {
            todos: [
              { content: '读数据', status: 'completed' },
              { content: '建模', status: 'in_progress' },
              { content: '出图', status: 'pending' },
            ],
            counts: { pending: 1, in_progress: 1, completed: 1 },
          },
        })}
      />,
    )

    expect(screen.getByText('完成 1/3 · 正在做 建模')).toBeInTheDocument()
    expect(screen.queryByText('建模')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /todo_write|更新计划/ }))
    expect(screen.getByText('建模')).toBeInTheDocument()
  })
})

describe('工具卡片 · 问答记录', () => {
  it('答过的提问：收起时读答案，点开是逐题回显', () => {
    render(
      <ToolCard
        tool={card({
          name: 'ask_user_question',
          details: {
            questions: [{ id: 'q1', question: '用哪个数据集？' }],
            answers: [{ questionId: 'q1', selected: ['订单'], custom: '近 30 天' }],
          },
        })}
      />,
    )

    expect(screen.getByText('订单、近 30 天')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /ask_user_question|向你提问/ }))
    expect(screen.getByText('用哪个数据集？')).toBeInTheDocument()
  })
})
