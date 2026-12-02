import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { ChatItem, ToolCardView } from '../../lib/ai/transcript'
import { TrajectoryPanel } from './TrajectoryPanel'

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

const tool = (over: Partial<ToolCardView> = {}): ToolCardView => ({
  id: 't1',
  name: 'get_dataset_fields',
  args: { datasetId: 'd1' },
  status: 'ok',
  resultText: '{"fields":[]}',
  durationMs: 120,
  startedAt: 3_000,
  ...over,
})

const conversation = (): ChatItem[] => [
  item({ id: 'u1', role: 'user', text: '查一下这个数据集', timestamp: 1_000 }),
  item({
    id: 'a1',
    text: '我先看看字段',
    timestamp: 2_000,
    usage: { input: 100, output: 20, cacheRead: 0, cacheWrite: 0 },
    timing: { durationMs: 1_200, ttftMs: 200 },
  }),
  item({
    id: 'a2',
    text: '字段拿到了',
    timestamp: 3_000,
    tools: [tool()],
    usage: { input: 120, output: 50, cacheRead: 0, cacheWrite: 0 },
    timing: { durationMs: 2_000, ttftMs: 500 },
    turnUsage: {
      calls: 2,
      input: 220,
      output: 70,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 290,
      cost: 0,
      models: ['m'],
      durationMs: 3_200,
      wallDurationMs: 4_000,
    },
  }),
]

const openImage = vi.fn()

const openPanel = () => {
  render(<TrajectoryPanel items={conversation()} onOpenImage={openImage} />)
  return screen.getByRole('region', { name: '轨迹' })
}

describe('轨迹面板 · 账本', () => {
  it('一行一枚 kind 标签；工具行是「名字 参数 → 结果」', () => {
    const panel = openPanel()
    // 泳道标签里也有「工具」两个字，所以 kind 标签要在表里数。
    const table = within(panel).getByRole('table')
    expect(within(table).getByText('用户')).toBeInTheDocument()
    expect(within(table).getAllByText('助手')).toHaveLength(2)
    expect(within(table).getByText('工具')).toBeInTheDocument()
    expect(within(table).getByText('get_dataset_fields')).toBeInTheDocument()
    expect(within(table).getByText('{"datasetId":"d1"}')).toBeInTheDocument()
    expect(within(table).getByText('{"fields":[]}')).toBeInTheDocument()
    // 轮次小牌
    expect(within(panel).getByText('第 1 轮')).toBeInTheDocument()
    // 工具栏只放三枚按钮（标题与统计归顶栏的 context，不在面板里写第二遍）
    const bar = within(panel).getByRole('toolbar', { name: '轨迹工具栏' })
    expect(within(bar).getByRole('button', { name: '实际时长' })).toBeInTheDocument()
    expect(within(bar).getByRole('button', { name: /所有轮次/ })).toBeInTheDocument()
    expect(within(bar).getByRole('button', { name: /所有调用/ })).toBeInTheDocument()
  })

  it('空会话给一句空态，不渲染表', () => {
    render(<TrajectoryPanel items={[]} onOpenImage={openImage} />)
    expect(screen.getByText('还没有轨迹')).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
  })
})

describe('轨迹面板 · 检查器', () => {
  it('点一行开详情：概述里是开始时间 / 总时长 / 首 token', () => {
    const panel = openPanel()
    fireEvent.click(within(panel).getByText('我先看看字段'))
    // 选中行的标记也是设计稿的名字（`data-selected='true'`，不是布尔属性）
    expect(panel.querySelector('.agent-traj__row[data-selected="true"]')).not.toBeNull()

    const details = screen.getByRole('complementary', { name: '事件详情' })
    expect(within(details).getByText('第 1 轮 · 第 1 步')).toBeInTheDocument()
    expect(within(details).getByText('总时长')).toBeInTheDocument()
    expect(within(details).getByText('1.2s')).toBeInTheDocument()
    expect(within(details).getByText('首 token')).toBeInTheDocument()
    expect(within(details).getByText('200ms')).toBeInTheDocument()
    expect(within(details).getByText('生成')).toBeInTheDocument()
    expect(within(details).getByText('1.0s')).toBeInTheDocument()
  })

  it('左边那条分割线在**行**里（1px 竖线塞进列方向会塌成 0 高，画不出来）', () => {
    const panel = openPanel()
    fireEvent.click(within(panel).getByText('我先看看字段'))
    const details = screen.getByRole('complementary', { name: '事件详情' })

    // 线是 aside 的第一个子项：它自己就是那条边界，与内容并排。
    const splitter = details.querySelector('[data-splitter]')
    expect(splitter).not.toBeNull()
    expect(details.firstElementChild).toBe(splitter)

    // jsdom 不算样式表，方向读源码钉住：只有 row 方向 1px 竖线才撑得满高。
    const css = readFileSync(resolve(process.cwd(), 'src/products/agent/trajectory.css'), 'utf8')
    const start = css.indexOf('.agent-traj__details {')
    const block = css.slice(start, css.indexOf('}', start))
    expect(block).toContain('flex-direction: row')
  })

  it('「用量」页分本次请求 / 本轮累计两组', () => {
    const panel = openPanel()
    // 这一条带着轮末用量（turnUsage），两组都会出来。
    fireEvent.click(within(panel).getByText('字段拿到了'))
    const details = screen.getByRole('complementary', { name: '事件详情' })
    fireEvent.click(within(details).getByRole('tab', { name: '用量' }))

    expect(within(details).getByText('本次请求')).toBeInTheDocument()
    expect(within(details).getByText('本轮累计')).toBeInTheDocument()
    expect(within(details).getAllByText('输入')).toHaveLength(2)
    expect(within(details).getByText('120')).toBeInTheDocument()
    expect(within(details).getByText('合计')).toBeInTheDocument()
    expect(within(details).getByText('290')).toBeInTheDocument()
  })

  it('工具行：参数页是格式化 JSON，结果页是结果正文', () => {
    const panel = openPanel()
    fireEvent.click(within(panel).getByText('get_dataset_fields'))
    const details = screen.getByRole('complementary', { name: '事件详情' })

    // 默认落在「概述」；参数要点开「参数」页。
    expect(within(details).getByText('耗时')).toBeInTheDocument()
    fireEvent.click(within(details).getByRole('tab', { name: '参数' }))
    expect(within(details).getByText(/"datasetId": "d1"/)).toBeInTheDocument()
    fireEvent.click(within(details).getByRole('tab', { name: '结果' }))
    expect(within(details).getByText('{"fields":[]}')).toBeInTheDocument()
  })

  it('Esc 关掉详情', () => {
    const panel = openPanel()
    fireEvent.click(within(panel).getByText('我先看看字段'))
    expect(screen.getByRole('complementary', { name: '事件详情' })).toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('complementary', { name: '事件详情' })).toBeNull()
  })
})

describe('轨迹面板 · 折叠与搜索', () => {
  it('「收起轮次」把整轮折成一行摘要', () => {
    const panel = openPanel()
    // 4 行（用户 + 两次调用 + 工具）
    expect(within(panel).getAllByRole('row')).toHaveLength(4)

    fireEvent.click(within(panel).getByRole('button', { name: '收起所有轮次' }))
    const rows = within(panel).getAllByRole('row')
    expect(rows).toHaveLength(1)
    // 折叠行高 20 靠这个属性（设计稿的 `data-collapsed-summary`），样式表按它选择。
    expect(rows[0]).toHaveAttribute('data-collapsed-summary', 'turn')
    expect(within(panel).getByText('2 个步骤 · 2 个工具调用')).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: '展开所有轮次' })).toBeInTheDocument()
  })

  it('折叠行点一下是展开，不是打开详情', () => {
    const panel = openPanel()
    fireEvent.click(within(panel).getByRole('button', { name: '收起所有轮次' }))
    expect(within(panel).getAllByRole('row')).toHaveLength(1)

    fireEvent.click(within(panel).getAllByRole('row')[0])
    expect(within(panel).getAllByRole('row')).toHaveLength(4)
    expect(screen.queryByRole('complementary', { name: '事件详情' })).toBeNull()
  })

  it('「收起调用」只折起助手那几步，用户行还在', () => {
    const panel = openPanel()
    fireEvent.click(within(panel).getByRole('button', { name: '收起所有调用' }))
    const rows = within(panel).getAllByRole('row')
    expect(rows).toHaveLength(3)
    expect(within(rows[0]).getByText('用户')).toBeInTheDocument()
  })

  it('搜索只留命中的行；没有命中先给一句提示', () => {
    const panel = openPanel()
    const input = within(panel).getByRole('searchbox', { name: '搜索轨迹' })

    fireEvent.change(input, { target: { value: 'get_dataset' } })
    expect(within(panel).getAllByRole('row')).toHaveLength(1)
    expect(within(panel).getByText('get_dataset_fields')).toBeInTheDocument()

    fireEvent.change(input, { target: { value: '不存在的东西' } })
    expect(within(panel).getByText('没有匹配的记录')).toBeInTheDocument()

    fireEvent.click(within(panel).getByRole('button', { name: '清除搜索' }))
    expect(within(panel).getAllByRole('row')).toHaveLength(4)
  })
})

describe('轨迹面板 · 时间概览', () => {
  it('三条泳道 + 每条记录一根条', () => {
    const panel = openPanel()
    const timeline = within(panel).getByLabelText(/时间线概览/)
    expect(within(timeline).getByText('输入')).toBeInTheDocument()
    expect(within(timeline).getByText('模型')).toBeInTheDocument()
    expect(within(timeline).getByText('工具')).toBeInTheDocument()
    expect(timeline.querySelectorAll('.agent-traj__tl-span')).toHaveLength(4)
  })

  it('「实际时长」是投影开关：默认序列（设计稿），按下才按时长', () => {
    const panel = openPanel()
    const toggle = within(panel).getByRole('button', { name: '实际时长' })
    const track = panel.querySelector('.agent-traj__tl-track')
    // 默认序列投影：真实会话的空闲时间不会把条挤成细线（设计稿 / DSH 的默认）。
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(track?.getAttribute('data-projection')).toBe('sequence')

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(track?.getAttribute('data-projection')).toBe('duration')
  })

  it('工具没有派发时刻时也落在泳道上（按本步结束推算，并写明来源）', () => {
    const items = [
      item({ id: 'u1', role: 'user', text: '查一下', timestamp: 1_000 }),
      item({
        id: 'a1',
        text: '我查一下',
        timestamp: 2_000,
        timing: { durationMs: 1_200, ttftMs: 200 },
        tools: [tool({ startedAt: undefined, durationMs: 120 })],
      }),
    ]
    render(<TrajectoryPanel items={items} onOpenImage={openImage} />)
    const panel = screen.getByRole('region', { name: '轨迹' })
    const toolSpan = panel.querySelector('.agent-traj__tl-span[data-timeline-span="tool"]')
    expect(toolSpan).not.toBeNull()

    fireEvent.click(within(panel).getByText('get_dataset_fields'))
    const details = screen.getByRole('complementary', { name: '事件详情' })
    expect(within(details).getByText('开始时间')).toBeInTheDocument()
    expect(within(details).getByText('由本步耗时推算')).toBeInTheDocument()
  })

  it('序列投影：每条等宽排布（不按真实时间挤成细线）', () => {
    const panel = openPanel()
    const spans = [...panel.querySelectorAll<HTMLElement>('.agent-traj__tl-span')]
    expect(spans).toHaveLength(4)
    // 每条占 1/4，从 0% 起依次排开
    expect(spans.map((span) => span.style.getPropertyValue('--left'))).toEqual([
      '0%',
      '25%',
      '50%',
      '75%',
    ])
    expect(spans.every((span) => span.style.getPropertyValue('--width') === '25%')).toBe(true)

    // 切成「实际时长」后改按真实时刻定位：第一条（用户消息）在时间域起点
    fireEvent.click(within(panel).getByRole('button', { name: '实际时长' }))
    const timed = [...panel.querySelectorAll<HTMLElement>('.agent-traj__tl-span')]
    expect(timed[0].style.getPropertyValue('--left')).toBe('0%')
    // 后面几条不再等距（真实时长不同）
    expect(timed.map((span) => span.style.getPropertyValue('--left'))).not.toEqual([
      '0%',
      '25%',
      '50%',
      '75%',
    ])
  })

  it('切到「实际时长」也不把条挤到左边：空档压掉，末条要铺到右端', () => {
    // 用户截图里的会话形状：第 1 轮在 08:00，第 2 轮隔了一小时。
    const hour = 3_600_000
    const items = [
      item({ id: 'u1', role: 'user', text: '早上的问题', timestamp: 1_000 }),
      item({
        id: 'a1',
        text: '早上的回答',
        timestamp: 2_000,
        timing: { durationMs: 1_000, ttftMs: 200 },
      }),
      item({ id: 'u2', role: 'user', text: '一小时后又问', timestamp: 1_000 + hour }),
      item({
        id: 'a2',
        text: '一小时后又答',
        timestamp: 2_000 + hour,
        timing: { durationMs: 1_000, ttftMs: 200 },
      }),
    ]
    render(<TrajectoryPanel items={items} onOpenImage={openImage} />)
    const panel = screen.getByRole('region', { name: '轨迹' })
    fireEvent.click(within(panel).getByRole('button', { name: '实际时长' }))

    const spans = [...panel.querySelectorAll<HTMLElement>('.agent-traj__tl-span')]
    const last = spans[spans.length - 1]
    const left = Number.parseFloat(last.style.getPropertyValue('--left'))
    const width = Number.parseFloat(last.style.getPropertyValue('--width'))
    // 最后一条必须贴着右端（按原始时间画的话它只会落在 ~0.03% 处）
    expect(left + width).toBeCloseTo(100, 1)
    // 两条助手回复都还看得见（用户消息本来就只有时刻，零宽是预期）
    const assistants = spans.filter(
      (span) => span.getAttribute('data-timeline-span') === 'assistant',
    )
    expect(assistants).toHaveLength(2)
    expect(
      assistants.every((span) => Number.parseFloat(span.style.getPropertyValue('--width')) > 1),
    ).toBe(true)
  })

  it('点时间线上的条 = 选中那条记录', () => {
    const panel = openPanel()
    const span = panel.querySelectorAll('.agent-traj__tl-span')[1]
    // 条上是"按下 → 抬起"的手势（照 DSH：点 span 才选中，点空白只建选区）
    fireEvent.pointerDown(span, { button: 0, clientX: 10 })
    fireEvent.pointerUp(window, { button: 0, clientX: 10 })
    expect(screen.getByRole('complementary', { name: '事件详情' })).toBeInTheDocument()
  })
})

describe('轨迹面板 · 请求圆点', () => {
  it('每条助手行一枚圆点，点名是「请求 #N」；点一下选中整请求', () => {
    const panel = openPanel()
    const dots = within(panel).getAllByRole('button', { name: /请求 #/ })
    // 两次调用两个圆点（工具行不出圆点：它挂在所属请求上）
    expect(dots).toHaveLength(2)
    expect(dots[0]).toHaveAccessibleName('请求 #1')

    fireEvent.click(dots[0])
    expect(dots[0]).toHaveAttribute('aria-pressed', 'true')
    // 选中请求时，头部改成「请求 #1」
    const details = screen.getByRole('complementary', { name: '事件详情' })
    expect(within(details).getByText('请求 #1')).toBeInTheDocument()
  })
})
