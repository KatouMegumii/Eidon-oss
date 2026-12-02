/**
 * 输入卡上方的提问浮窗（2026-11-12）。
 *
 * 用户 2026-11-12："能不能跟 dsh 一样，出现在对话框上的浮窗里"——所以这里钉的
 * 不是"卡片长什么样"，而是**它长在哪儿、答完就消失**：
 * ① 有提问才出现（没有就什么都不画，不留一个空壳）；
 * ② 选项 / 自由回答 / 跳过都能把答案交回发起它的那次调用；
 * ③ 答完之后卡片立刻消失（记录留在对话里那条工具行上）。
 */
import { describe, it, expect, afterEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { AskDock } from './AskDock'
import { askUser, normalizeQuestions, resetPendingQuestions } from '../../lib/ai/askUser'

const ask = (id = 'c1') =>
  askUser(
    id,
    normalizeQuestions([
      {
        header: '选数据源',
        question: '用哪个数据集？',
        options: [{ label: '订单' }, { label: '流量' }],
      },
    ]),
  )

afterEach(() => {
  resetPendingQuestions()
})

describe('提问浮窗 · 出现', () => {
  it('没有提问时什么都不画', () => {
    const { container } = render(<AskDock />)
    expect(container).toBeEmptyDOMElement()
  })

  it('有提问时画出问题与选项', () => {
    void ask()
    render(<AskDock />)

    expect(screen.getByLabelText('等你回答')).toBeInTheDocument()
    expect(screen.getByText('用哪个数据集？')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '订单' })).toBeInTheDocument()
  })
})

describe('提问浮窗 · 作答', () => {
  it('选一项 + 提交：答案回到发起它的那次调用，卡片随即消失', async () => {
    const running = ask()
    render(<AskDock />)

    fireEvent.click(screen.getByRole('button', { name: '订单' }))
    fireEvent.click(screen.getByRole('button', { name: '提交' }))

    await expect(running).resolves.toEqual([{ questionId: 'q1', selected: ['订单'] }])
    await waitFor(() => expect(screen.queryByText('用哪个数据集？')).not.toBeInTheDocument())
  })

  it('没答完时提交是禁用的', () => {
    void ask()
    render(<AskDock />)
    expect(screen.getByRole('button', { name: '提交' })).toBeDisabled()
  })

  it('选项里没有的答案走自由回答', async () => {
    const running = ask('c2')
    render(<AskDock />)

    fireEvent.change(screen.getByLabelText('其他回答'), { target: { value: '上周那份快照' } })
    fireEvent.click(screen.getByRole('button', { name: '提交' }))

    await expect(running).resolves.toEqual([
      { questionId: 'q1', selected: [], custom: '上周那份快照' },
    ])
  })

  it('「跳过」交一份空回答（不是取消这一轮）', async () => {
    const running = ask('c3')
    render(<AskDock />)

    fireEvent.click(screen.getByRole('button', { name: '跳过' }))

    await expect(running).resolves.toEqual([])
    await waitFor(() => expect(screen.queryByText('用哪个数据集？')).not.toBeInTheDocument())
  })

  it('单选再点一次是取消选中', () => {
    void ask('c4')
    render(<AskDock />)

    const option = screen.getByRole('button', { name: '订单' })
    fireEvent.click(option)
    expect(option).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(option)
    expect(option).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('提问浮窗 · 多题分页', () => {
  const two = () =>
    askUser(
      'c9',
      normalizeQuestions([
        {
          header: '选数据源',
          question: '用哪个数据集？',
          options: [{ label: '订单' }, { label: '流量' }],
        },
        {
          header: '选口径',
          question: '按什么口径算？',
          options: [{ label: '含退款' }, { label: '不含退款' }],
        },
      ]),
    )

  it('一次只画一道，右上角给页码', () => {
    void two()
    render(<AskDock />)

    expect(screen.getByText('1 / 2')).toBeInTheDocument()
    expect(screen.getByText('用哪个数据集？')).toBeInTheDocument()
    expect(screen.queryByText('按什么口径算？')).not.toBeInTheDocument()
  })

  it('单选选完自动翻到下一道；没答完时提交是禁用的', () => {
    void two()
    render(<AskDock />)

    expect(screen.getByRole('button', { name: '提交' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '订单' }))

    expect(screen.getByText('2 / 2')).toBeInTheDocument()
    expect(screen.getByText('按什么口径算？')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '提交' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: '含退款' }))
    expect(screen.getByRole('button', { name: '提交' })).toBeEnabled()
  })

  it('两道都答完再提交：整组答案一起交出去', async () => {
    const running = two()
    render(<AskDock />)

    fireEvent.click(screen.getByRole('button', { name: '订单' }))
    fireEvent.click(screen.getByRole('button', { name: '含退款' }))
    fireEvent.click(screen.getByRole('button', { name: '提交' }))

    await expect(running).resolves.toEqual([
      { questionId: 'q1', selected: ['订单'] },
      { questionId: 'q2', selected: ['含退款'] },
    ])
  })

  it('「跳过」只跳过当前这道，别的答案照交', async () => {
    const running = two()
    render(<AskDock />)

    fireEvent.click(screen.getByRole('button', { name: '订单' }))
    // 现在在第二题：跳过它 → 只交第一题的答案
    fireEvent.click(screen.getByRole('button', { name: '跳过' }))

    await expect(running).resolves.toEqual([{ questionId: 'q1', selected: ['订单'] }])
  })

  it('翻页按钮能退回上一题改答案', () => {
    void two()
    render(<AskDock />)

    fireEvent.click(screen.getByRole('button', { name: '订单' }))
    fireEvent.click(screen.getByRole('button', { name: '上一题' }))
    expect(screen.getByText('1 / 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '订单' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('提问浮窗 · 只有自由回答的题', () => {
  it('填了字就能提交（之前按钮一直是灰的：禁用条件写成了"全部答完"）', async () => {
    const running = askUser(
      'c5',
      normalizeQuestions([{ header: '空提交-1', question: '这题不给选项，请留空不要填。' }]),
    )
    render(<AskDock />)

    const submit = screen.getByRole('button', { name: '提交' })
    expect(submit).toBeDisabled()

    fireEvent.change(screen.getByLabelText('其他回答'), { target: { value: 'dsada' } })
    expect(submit).toBeEnabled()

    fireEvent.click(submit)
    await expect(running).resolves.toEqual([{ questionId: 'q1', selected: [], custom: 'dsada' }])
  })

  it('输入框里按 Enter 前进；最后一道则是交卷；Shift+Enter 不前进', async () => {
    const running = askUser(
      'c6',
      normalizeQuestions([{ question: '第一道' }, { question: '第二道' }]),
    )
    render(<AskDock />)

    const input = screen.getByLabelText('其他回答')
    fireEvent.change(input, { target: { value: '一是' } })
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    // Shift+Enter 是换行，不翻页
    expect(screen.getByText('1 / 2')).toBeInTheDocument()

    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByText('2 / 2')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('其他回答'), { target: { value: '二是' } })
    fireEvent.keyDown(screen.getByLabelText('其他回答'), { key: 'Enter' })

    await expect(running).resolves.toEqual([
      { questionId: 'q1', selected: [], custom: '一是' },
      { questionId: 'q2', selected: [], custom: '二是' },
    ])
  })

  it('当前这道答了、后面还空着：点提交跳到那一道，不交半份', () => {
    void askUser(
      'c7',
      normalizeQuestions([
        { question: '第一道', options: [{ label: 'A' }, { label: 'B' }] },
        { question: '第二道', options: [{ label: 'C' }, { label: 'D' }] },
      ]),
    )
    render(<AskDock />)

    fireEvent.click(screen.getByRole('button', { name: 'A' })) // 自动翻到第二道
    fireEvent.click(screen.getByRole('button', { name: '上一题' })) // 回到第一道（已答）
    expect(screen.getByText('1 / 2')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '提交' }))

    // 没交卷，而是把用户带到没答的那一道
    expect(screen.getByText('2 / 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '提交' })).toBeDisabled()
  })
})

describe('提问浮窗 · 单选圆、多选方框', () => {
  it('单选是圆（选中在 CSS 里画内点，不出现勾），也没有 1 / 2 / 3 序号', () => {
    void askUser(
      'c8',
      normalizeQuestions([{ question: '选一个', options: [{ label: '订单' }, { label: '流量' }] }]),
    )
    render(<AskDock />)

    const option = screen.getByRole('button', { name: '订单' })
    const marker = option.querySelector('.agent-ask__marker')
    expect(marker).not.toBeNull()
    expect(marker).toHaveAttribute('data-shape', 'radio')
    expect(marker?.querySelector('svg')).toBeNull()
    expect(option.textContent).toBe('订单')

    fireEvent.click(option)
    expect(option).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('提问浮窗 · 可多选提示', () => {
  it('可多选的题：eyebrow 那一行右侧写「可多选」', () => {
    void askUser(
      'c9',
      normalizeQuestions([
        {
          header: '选字段',
          question: '要哪几列？',
          multi_select: true,
          options: [{ label: 'gmv' }, { label: '订单数' }],
        },
      ]),
    )
    render(<AskDock />)

    expect(screen.getByText('可多选')).toBeInTheDocument()
    expect(screen.getByText('选字段')).toBeInTheDocument()
  })

  it('单选的题不写（框长得一样，全靠这一处区分）', () => {
    void askUser(
      'c10',
      normalizeQuestions([
        {
          header: '选数据源',
          question: '用哪个数据集？',
          options: [{ label: '订单' }, { label: '流量' }],
        },
      ]),
    )
    render(<AskDock />)

    expect(screen.queryByText('可多选')).not.toBeInTheDocument()
  })

  it('只有一道可多选的题（没有分页）时，那一行照样出', () => {
    void askUser(
      'c11',
      normalizeQuestions([
        { question: '要哪几列？', multi_select: true, options: [{ label: 'gmv' }] },
      ]),
    )
    render(<AskDock />)

    expect(screen.getByText('可多选')).toBeInTheDocument()
    expect(screen.queryByText('1 / 1')).not.toBeInTheDocument()
  })
})

describe('提问浮窗 · 多选是方框 + 勾', () => {
  it('可多选的题：行首是方框，选中才出现勾', () => {
    void askUser(
      'c12',
      normalizeQuestions([
        { question: '要哪几列？', multi_select: true, options: [{ label: 'gmv' }] },
      ]),
    )
    render(<AskDock />)

    const option = screen.getByRole('button', { name: 'gmv' })
    const marker = option.querySelector('.agent-ask__marker')
    expect(marker).toHaveAttribute('data-shape', 'box')
    expect(marker?.querySelector('svg')).toBeNull()

    fireEvent.click(option)
    expect(marker?.querySelector('svg')).not.toBeNull()
  })
})

describe('提问浮窗 · 计时等待', () => {
  const timed = (id: string) =>
    askUser(
      id,
      normalizeQuestions([
        { header: '选一个', question: '用哪个数据集？', options: [{ label: '订单' }] },
      ]),
      { timeoutMs: 120_000 },
    )

  it('有时限就显示倒计时；「慢慢回答」把它撤掉', () => {
    void timed('c13')
    render(<AskDock />)

    expect(screen.getByText(/剩余 2:00|剩余 1:59/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '慢慢回答' }))

    expect(screen.queryByText(/剩余/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '慢慢回答' })).not.toBeInTheDocument()
  })

  it('焦点进到卡片里就暂停（不把正看着的卡片抽走）', () => {
    void timed('c14')
    render(<AskDock />)

    // 用真的 `.focus()`：React 的 onFocus 走冒泡的 focusin，fireEvent.focus 不冒泡。
    act(() => screen.getByRole('button', { name: '订单' }).focus())

    expect(screen.getByText('已暂停')).toBeInTheDocument()
  })

  it('不限时的那次不显示倒计时（测试与别处直接 askUser 时）', () => {
    void askUser('c15', normalizeQuestions([{ question: '随便说说' }]))
    render(<AskDock />)

    expect(screen.queryByText(/剩余/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '慢慢回答' })).not.toBeInTheDocument()
  })
})
