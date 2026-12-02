/**
 * 输入卡上方的任务浮窗（2026-11-12）。
 *
 * 照 DSH 的 `TodoPanel`：默认收起、常态一行，点开才是清单。这里钉四件事：
 * ① 只画**最后一轮**的清单（三天前那张计划不该一直浮在输入框上方）；
 * ② 没有清单就什么都不画；
 * ③ 收起时不渲染列表（"不显示就不渲染"，不是靠 CSS 藏）；
 * ④ 三种状态各自读得出来（进行中 / 已完成 / 待处理）。
 */
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { TodoDock } from './TodoDock'
import { useAgentStore } from '../../store/agentStore'
import type { ChatItem } from '../../lib/ai/transcript'
import type { ToolCardView } from '../../lib/ai/transcript'

const tool = (over: Partial<ToolCardView> = {}): ToolCardView => ({
  id: 't1',
  name: 'todo_write',
  args: {},
  status: 'ok',
  resultText: '{}',
  ...over,
})

const item = (over: Partial<ChatItem> = {}): ChatItem => ({
  id: 'i1',
  index: 0,
  role: 'assistant',
  text: '',
  thinking: '',
  streaming: false,
  error: null,
  stopped: false,
  tools: [],
  ...over,
})

const withPlan = (todos: Array<{ content: string; status: string }>) =>
  useAgentStore.setState({
    items: [
      item({ id: 'u1', role: 'user', text: '帮我整理这页' }),
      item({ id: 'a1', tools: [tool({ details: { todos, counts: {} } })] }),
    ],
  })

afterEach(() => {
  cleanup()
  useAgentStore.setState({ items: [] })
})

describe('任务浮窗 · 出现与收起', () => {
  it('没有清单时什么都不画', () => {
    useAgentStore.setState({ items: [item({ role: 'user', text: '你好' })] })
    const { container } = render(<TodoDock />)
    expect(container).toBeEmptyDOMElement()
  })

  it('默认收起：只画一行「任务 + 进度」，列表不进 DOM', () => {
    withPlan([
      { content: '读数据', status: 'completed' },
      { content: '建模', status: 'in_progress' },
    ])
    render(<TodoDock />)

    expect(screen.getByText('任务')).toBeInTheDocument()
    expect(screen.getByText('完成 1/2 · 正在做 建模')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /任务/ })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('读数据')).not.toBeInTheDocument()
  })

  it('点开才画清单，三种状态都在', () => {
    withPlan([
      { content: '读数据', status: 'completed' },
      { content: '建模', status: 'in_progress' },
      { content: '出图', status: 'pending' },
    ])
    render(<TodoDock />)

    fireEvent.click(screen.getByRole('button', { name: /任务/ }))

    expect(screen.getByRole('button', { name: /任务/ })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('读数据')).toBeInTheDocument()
    expect(screen.getByText('建模')).toBeInTheDocument()
    expect(screen.getByText('出图')).toBeInTheDocument()
    // 状态是给读屏的（视觉上只有一枚点）
    expect(screen.getByRole('img', { name: '已完成' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: '进行中' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: '待处理' })).toBeInTheDocument()
  })
})

describe('任务浮窗 · 只认最后一轮', () => {
  it('更早那轮的清单不浮上来', () => {
    useAgentStore.setState({
      items: [
        item({ id: 'u1', role: 'user', text: '第一件事' }),
        item({
          id: 'a1',
          tools: [tool({ details: { todos: [{ content: '旧计划', status: 'pending' }] } })],
        }),
        item({ id: 'u2', role: 'user', text: '第二件事' }),
        item({ id: 'a2', text: '好的' }),
      ],
    })

    const { container } = render(<TodoDock />)
    expect(container).toBeEmptyDOMElement()
  })

  it('同一轮里后写的那份覆盖前一份', () => {
    useAgentStore.setState({
      items: [
        item({ id: 'u1', role: 'user', text: '做三件事' }),
        item({
          id: 'a1',
          tools: [
            tool({ id: 't1', details: { todos: [{ content: '第一版', status: 'pending' }] } }),
          ],
        }),
        item({
          id: 'a2',
          tools: [
            tool({ id: 't2', details: { todos: [{ content: '第二版', status: 'completed' }] } }),
          ],
        }),
      ],
    })

    render(<TodoDock />)
    expect(screen.getByText('完成 1/1 · 全部完成')).toBeInTheDocument()
  })
})
