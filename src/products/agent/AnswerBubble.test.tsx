/**
 * 回答气泡（2026-11-12）。
 *
 * 它回答的是"我刚才选了什么"——答完卡片就消失了，过程组又默认收起，
 * 没有它就再也看不见那次问答。所以这里钉两件事：逐题回显、认不出来就不画。
 */
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AnswerBubble } from './AnswerBubble'
import type { ToolCardView } from '../../lib/ai/transcript'

const card = (details: unknown): ToolCardView => ({
  id: 't1',
  name: 'ask_user_question',
  args: {},
  status: 'ok',
  resultText: '{}',
  details,
})

describe('回答气泡', () => {
  it('逐题回显：问题浅一档、答案是自己选的那些', () => {
    render(
      <AnswerBubble
        tool={card({
          questions: [
            { id: 'q1', question: '用哪个数据集？' },
            { id: 'q2', question: '按什么口径？' },
          ],
          answers: [
            { questionId: 'q1', selected: ['订单'] },
            { questionId: 'q2', selected: [], custom: '近 30 天' },
          ],
        })}
      />,
    )

    expect(screen.getByText('用哪个数据集？')).toBeInTheDocument()
    expect(screen.getByText('订单')).toBeInTheDocument()
    expect(screen.getByText('按什么口径？')).toBeInTheDocument()
    expect(screen.getByText('近 30 天')).toBeInTheDocument()
  })

  it('认不出来的形状就不画（老记录 / 空答案）', () => {
    const { container } = render(<AnswerBubble tool={card({ answers: [] })} />)
    expect(container).toBeEmptyDOMElement()
  })
})
