import { describe, it, expect } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { SessionStatsBar } from './SessionStatsBar'
import { TooltipLayer } from '../../components/controls/Tooltip'
import type { ChatItem } from '../../lib/ai/transcript'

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

const usage = (input: number, cacheRead: number, cacheWrite: number, output: number) => ({
  input,
  cacheRead,
  cacheWrite,
  output,
})

/** 两轮、带用量与耗时的对话（数字与 sessionStats.test 那组一致）。 */
const items: ChatItem[] = [
  item({ id: 'u1', index: 0, role: 'user' }),
  item({
    id: 'a1',
    index: 1,
    usage: usage(100, 900, 0, 50),
    timing: { durationMs: 2_000, ttftMs: 500 },
    tools: [{ id: 't1', name: 'x', args: {}, status: 'ok', resultText: '', durationMs: 300 }],
  }),
  item({ id: 'u2', index: 2, role: 'user' }),
  item({
    id: 'a2',
    index: 3,
    usage: usage(200, 1_800, 100, 100),
    timing: { durationMs: 4_000, ttftMs: 1_000 },
  }),
]

const renderBar = (list: ChatItem[] = items) =>
  render(<SessionStatsBar items={list} contextWindow={200_000} />)

describe('会话统计条（照 DSH）', () => {
  it('没有读数时**仍然占住这一行**（空着，但不让输入卡被顶跳）', () => {
    const { container } = renderBar([item({ id: 'u1', index: 0, role: 'user' })])
    const bar = container.querySelector('.ai-stats')
    expect(bar).not.toBeNull()
    expect(bar).toHaveAttribute('data-empty')
    // 空态没有可点的读数，也不冒充一个 group
    expect(screen.queryByRole('group', { name: '会话统计' })).toBeNull()
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })

  it('读历史那一程画**框架**（用户 2026-11-19："下面的那个条也做成框架的"）', () => {
    const { container } = render(<SessionStatsBar items={[]} contextWindow={200_000} loading />)
    const bar = container.querySelector('.ai-stats')!
    expect(bar).toHaveAttribute('role', 'status')
    expect(bar.getAttribute('aria-label')).toBe('会话统计载入中')
    // 三块骨架（窄对话两块），没有可点的读数
    expect(container.querySelectorAll('.ai-stats .skeleton').length).toBe(3)
    expect(screen.queryAllByRole('button')).toHaveLength(0)

    // 窄对话（四栏竖栏）：只留两块
    const narrow = render(<SessionStatsBar items={[]} contextWindow={200_000} loading compact />)
    expect(narrow.container.querySelectorAll('.ai-stats .skeleton').length).toBe(2)
  })

  it('三枚读数：轮/步·速度、token 总量·缓存命中、上下文百分比', () => {
    renderBar()
    expect(screen.getByRole('group', { name: '会话统计' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '2 轮 2 步 · 33 tok/s' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '3.3K tok · 缓存命中 87%' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '上下文已用 1%' })).toBeInTheDocument()
  })

  it('窄对话（compact）：只留 token 与上下文两项，过程读数（轮/步·速度）不出现', () => {
    render(<SessionStatsBar items={items} contextWindow={200_000} compact />)

    expect(screen.queryByRole('button', { name: '2 轮 2 步 · 33 tok/s' })).toBeNull()
    expect(screen.getByRole('button', { name: '3.3K tok · 缓存命中 87%' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '上下文已用 1%' })).toBeInTheDocument()
  })

  it('点第一枚：弹出「会话统计」，内容照 DSH', () => {
    renderBar()
    fireEvent.click(screen.getByRole('button', { name: '2 轮 2 步 · 33 tok/s' }))
    const dialog = screen.getByRole('dialog', { name: '会话统计' })
    expect(within(dialog).getByText('模型用时')).toBeInTheDocument()
    expect(within(dialog).getByText('6秒')).toBeInTheDocument()
    expect(within(dialog).getByText('工具调用用时')).toBeInTheDocument()
    expect(within(dialog).getByText('0.3秒')).toBeInTheDocument()
    // TTFT 平均 = (500 + 1000) / 2 = 750ms
    expect(within(dialog).getByText('首 token 平均（TTFT）')).toBeInTheDocument()
    expect(within(dialog).getByText('0.8秒')).toBeInTheDocument()
    expect(within(dialog).getByText('输出速度（TPS）')).toBeInTheDocument()
    expect(within(dialog).getByText('33 tok/s')).toBeInTheDocument()
  })

  it('点第二枚：弹出「Token 用量」，标题带精确总量，明细逐项', () => {
    renderBar()
    fireEvent.click(screen.getByRole('button', { name: '3.3K tok · 缓存命中 87%' }))
    const dialog = screen.getByRole('dialog', { name: 'Token 用量' })
    expect(within(dialog).getByText('3,250 tok')).toBeInTheDocument()
    expect(within(dialog).getByText('缓存命中')).toBeInTheDocument()
    expect(within(dialog).getByText('87%')).toBeInTheDocument()
    expect(within(dialog).getByText('未缓存输入')).toBeInTheDocument()
    expect(within(dialog).getByText('300 tok')).toBeInTheDocument()
    expect(within(dialog).getByText('缓存读取')).toBeInTheDocument()
    expect(within(dialog).getByText('2,700 tok')).toBeInTheDocument()
    expect(within(dialog).getByText('缓存写入')).toBeInTheDocument()
    expect(within(dialog).getByText('100 tok')).toBeInTheDocument()
    expect(within(dialog).getByText('输出')).toBeInTheDocument()
    expect(within(dialog).getByText('150 tok')).toBeInTheDocument()
  })

  it('点第三枚：上下文卡片「~已用 / 窗口」+ 占用条', () => {
    renderBar()
    fireEvent.click(screen.getByRole('button', { name: '上下文已用 1%' }))
    const dialog = screen.getByRole('dialog', { name: '上下文已用' })
    expect(within(dialog).getByText('~2.2K / 200K')).toBeInTheDocument()
    const segment = dialog.querySelector('.ai-stats__ctx-segment') as HTMLElement
    expect(segment.style.width).toBe('1%')
  })

  it('有请求体构成时：上下文卡片显示三块分项与三色占用条', () => {
    render(
      <SessionStatsBar
        items={items}
        contextWindow={200_000}
        composition={{ systemTokens: 100, toolsTokens: 200, messageTokens: 700 }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '上下文已用 1%' }))
    const dialog = screen.getByRole('dialog', { name: '上下文已用' })
    expect(within(dialog).getByText('系统提示词')).toBeInTheDocument()
    expect(within(dialog).getByText('工具定义')).toBeInTheDocument()
    expect(within(dialog).getByText('对话消息')).toBeInTheDocument()
    // 最后一次 prompt = 200 + 1800 + 100 = 2100；按 1:2:7 缩放
    expect(within(dialog).getByText('~210')).toBeInTheDocument()
    expect(within(dialog).getByText('~420')).toBeInTheDocument()
    expect(within(dialog).getByText('~1.5K')).toBeInTheDocument()
    const segments = dialog.querySelectorAll('.ai-stats__ctx-segment')
    expect(segments).toHaveLength(3)
    expect(segments[0].className).toContain('ai-stats__ctx-segment--system')
    expect(segments[2].className).toContain('ai-stats__ctx-segment--messages')
  })

  it('Esc 关掉卡片', async () => {
    renderBar()
    fireEvent.click(screen.getByRole('button', { name: '2 轮 2 步 · 33 tok/s' }))
    expect(screen.getByRole('dialog', { name: '会话统计' })).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('点外面关掉卡片', async () => {
    renderBar()
    fireEvent.click(screen.getByRole('button', { name: '上下文已用 1%' }))
    expect(screen.getByRole('dialog', { name: '上下文已用' })).toBeInTheDocument()
    fireEvent.pointerDown(document.body)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('悬浮说明朝上长：这一行贴着窗口底，朝下会出窗口', async () => {
    render(
      <>
        <SessionStatsBar items={items} contextWindow={200_000} />
        <TooltipLayer />
      </>,
    )
    // DSH 只给上下文那枚挂了说明
    const trigger = document.querySelector<HTMLElement>('.ai-stats__trigger[data-tooltip]')!
    expect(trigger).toHaveAttribute('data-tooltip-side', 'top')
    fireEvent.pointerOver(trigger)
    // 同上：整仓并行时说明气泡可能要 1s 以上才挂上（单跑是几十毫秒）。
    const tip = await screen.findByRole('tooltip', {}, { timeout: 3000 })
    expect(tip).toHaveTextContent(/^上下文已用 \d+%$/)
    expect(tip.parentElement).toHaveAttribute('data-side', 'top')
  })

  it('弹窗左对齐触发器、向右展开（不再有右对齐的 --end）', () => {
    renderBar()
    fireEvent.click(screen.getByRole('button', { name: '上下文已用 1%' }))
    const panel = screen.getByRole('dialog', { name: '上下文已用' })
    expect(panel.className).toContain('ai-stats__panel--context')
    expect(panel.className).not.toContain('ai-stats__panel--end')
    // 定位与夹取归原语：卡片层挂在定位层上（`--z-float`：正文之上、菜单/模态之下）
    expect(panel.closest('.ai-stats__panel-layer')).not.toBeNull()
  })

  it('圆环按已用比例画弧（strokeDasharray），轨道与填充是两个圆', () => {
    renderBar()
    const fill = document.querySelector('.ai-stats__ring-fill') as SVGCircleElement
    const track = document.querySelector('.ai-stats__ring-track')
    expect(track).not.toBeNull()
    // r = 5.5 → 周长 34.56；1% → 0.3456
    const [dash] = (fill.getAttribute('stroke-dasharray') ?? '').split(' ')
    expect(Number(dash)).toBeCloseTo((2 * Math.PI * 5.5) / 100, 3)
    expect(fill.getAttribute('transform')).toBe('rotate(-90 7 7)')
  })
})
