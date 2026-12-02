import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, fireEvent, waitFor } from '@testing-library/react'
import { renderWithQuery as render } from '../../test/renderWithQuery.testkit'
import { agentMemoryApi } from '../../lib/agentMemoryApi'
import { MemoryPanel } from './components/MemoryPanel'

vi.mock('../../lib/agentMemoryApi', () => ({
  agentMemoryApi: {
    list: vi.fn(),
    add: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  },
}))

const api = vi.mocked(agentMemoryApi)

const memory = (
  id: string,
  text: string,
  updatedAt = 1_700_000_000,
  source: 'manual' | 'auto' = 'manual',
) => ({ id, text, source, created_at: updatedAt, updated_at: updatedAt })

/** 一条"长记忆"：首行是标题，展开才看得到正文的其余部分。 */
const LONG = '金额单位统一用万元\n报表里的金额都按这个单位，不要再写「元」。'

beforeEach(() => {
  vi.clearAllMocks()
  api.list.mockResolvedValue([memory('m1', '金额单位统一用万元'), memory('m2', '报告按周汇总')])
  api.update.mockImplementation(async (id, text) => memory(id, text, 1_700_000_500))
  api.remove.mockResolvedValue(true)
})

describe('设置 · 记忆（列表）', () => {
  it('一条一行：标题取正文首行，收起时不铺全文', async () => {
    api.list.mockResolvedValue([memory('m1', LONG)])
    render(<MemoryPanel />)

    const toggle = await screen.findByRole('button', { name: /金额单位统一用万元/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(document.querySelector('.mem-item__text')).toBeNull()
  })

  it('点一条展开看全文，再点收起', async () => {
    api.list.mockResolvedValue([memory('m1', LONG)])
    render(<MemoryPanel />)

    const toggle = await screen.findByRole('button', { name: /金额单位统一用万元/ })
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(document.querySelector('.mem-item__text')?.textContent).toBe(LONG)

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })

  it('「全部展开 / 全部收起」一次管所有条', async () => {
    render(<MemoryPanel />)
    await screen.findByText('金额单位统一用万元')

    fireEvent.click(screen.getByRole('button', { name: '全部展开' }))
    expect(document.querySelectorAll('.mem-item--open')).toHaveLength(2)
    expect(screen.getByRole('button', { name: '全部收起' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '全部收起' }))
    expect(document.querySelectorAll('.mem-item--open')).toHaveLength(0)
  })

  it('空列表给一句怎么产生记忆，不铺假行', async () => {
    api.list.mockResolvedValue([])
    render(<MemoryPanel />)
    expect(await screen.findByText(/还没有记忆/)).toBeInTheDocument()
    expect(document.querySelectorAll('.mem-item')).toHaveLength(0)
  })

  it('搜索只过滤这份列表（不写库）', async () => {
    render(<MemoryPanel />)
    await screen.findByText('金额单位统一用万元')

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索记忆' }), {
      target: { value: '周汇' },
    })
    expect(screen.queryByText('金额单位统一用万元')).not.toBeInTheDocument()
    expect(screen.getByText('报告按周汇总')).toBeInTheDocument()

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索记忆' }), {
      target: { value: '不存在的' },
    })
    expect(screen.getByText('没有匹配的记忆')).toBeInTheDocument()
  })
})

describe('设置 · 记忆（改 / 删）', () => {
  it('就地编辑：展开原文、改完保存 → 写库并刷新列表', async () => {
    render(<MemoryPanel />)
    await screen.findByText('金额单位统一用万元')

    fireEvent.click(screen.getAllByRole('button', { name: '编辑这条记忆' })[0])
    const editor = screen.getByRole('textbox', { name: '记忆内容' })
    expect(editor).toHaveValue('金额单位统一用万元')

    api.list.mockResolvedValue([memory('m1', '金额单位用万元'), memory('m2', '报告按周汇总')])
    fireEvent.change(editor, { target: { value: '金额单位用万元' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(api.update).toHaveBeenCalledWith('m1', '金额单位用万元'))
    await waitFor(() => expect(screen.queryByRole('textbox', { name: '记忆内容' })).toBeNull())
    // 展开着的那条标题与正文都带这句：只看标题那一截
    expect(
      await screen.findByText('金额单位用万元', { selector: '.mem-item__title' }),
    ).toBeInTheDocument()
  })

  it('编辑可以取消：不动数据、不留草稿', async () => {
    render(<MemoryPanel />)
    await screen.findByText('金额单位统一用万元')

    fireEvent.click(screen.getAllByRole('button', { name: '编辑这条记忆' })[0])
    fireEvent.change(screen.getByRole('textbox', { name: '记忆内容' }), {
      target: { value: '改了一半' },
    })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))

    expect(api.update).not.toHaveBeenCalled()
    expect(screen.queryByRole('textbox', { name: '记忆内容' })).toBeNull()
    expect(
      screen.getByText('金额单位统一用万元', { selector: '.mem-item__title' }),
    ).toBeInTheDocument()
  })

  it('删除要二次确认；确认后删库并刷新列表', async () => {
    render(<MemoryPanel />)
    await screen.findByText('金额单位统一用万元')

    fireEvent.click(screen.getAllByRole('button', { name: '删掉这条记忆' })[0])
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(
      screen.getByText('金额单位统一用万元', { selector: '.modal-confirm__message' }),
    ).toBeInTheDocument()

    api.list.mockResolvedValue([memory('m2', '报告按周汇总')])
    fireEvent.click(screen.getByRole('button', { name: '删掉' }))

    await waitFor(() => expect(api.remove).toHaveBeenCalledWith('m1'))
    await waitFor(() => expect(screen.queryByText('金额单位统一用万元')).not.toBeInTheDocument())
  })

  it('取消不动数据', async () => {
    render(<MemoryPanel />)
    await screen.findByText('金额单位统一用万元')

    fireEvent.click(screen.getAllByRole('button', { name: '删掉这条记忆' })[0])
    fireEvent.click(await screen.findByRole('button', { name: '取消' }))

    expect(api.remove).not.toHaveBeenCalled()
    expect(screen.getByText('金额单位统一用万元')).toBeInTheDocument()
  })
})

describe('设置 · 记忆 · 自动记忆', () => {
  it('设置与记忆分成两块：开关在「自动记忆」那块，不在记忆卡片里', async () => {
    render(<MemoryPanel />)
    await screen.findByText('金额单位统一用万元')

    const toggle = screen.getByRole('switch', { name: '自动记住对话里的长期约定' })
    expect(toggle.closest('.mem-card')).toBeNull()
    expect(toggle.closest('.ap-rows')).not.toBeNull()
  })

  it('默认开着；关掉之后写进偏好（下次进来还是关的）', async () => {
    render(<MemoryPanel />)
    const toggle = await screen.findByRole('switch', { name: '自动记住对话里的长期约定' })
    expect(toggle).toHaveAttribute('aria-checked', 'true')

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(localStorage.getItem('eidon-agent-memory')).toContain('false')
  })

  it('助手自己提炼的那几条标「自动」（用户一眼看出哪条不是自己确认的）', async () => {
    api.list.mockResolvedValue([
      memory('m1', '金额单位统一用万元'),
      memory('m2', '报表按周汇总', 1_700_000_000, 'auto'),
    ])
    render(<MemoryPanel />)

    await screen.findByText('金额单位统一用万元')
    const tags = document.querySelectorAll('.mem-item__tag')
    expect(tags).toHaveLength(1)
    expect(tags[0].textContent).toBe('自动')
  })
})
