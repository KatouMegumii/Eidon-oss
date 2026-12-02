/**
 * `ask_user_question` 的契约（2026-11-12）。
 *
 * 这条工具跟别的不同：它是**一个通道**，不是一次查询。所以测的不是"返回了什么数据"，
 * 而是三件事：
 * ① 参数再离谱也能收成能画的样子（空问题 / 空选项 / 超长 / 超过三个问题）；
 * ② 回答真的回到**发起它的那一次调用**（id = toolCallId），不属于本问题的选项被丢掉；
 * ③ 取消必须让工具**报错而不是假装答过** —— "看起来问过了"是这里最坏的失败方式。
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import {
  ASK_TIMEOUT_MS,
  answerQuestion,
  askUser,
  cancelPendingQuestions,
  findPendingQuestion,
  keepWaiting,
  normalizeAnswers,
  normalizeQuestions,
  pauseQuestion,
  resumeQuestion,
  pendingQuestions,
  resetPendingQuestions,
  MAX_OPTIONS,
  MAX_QUESTIONS,
  MAX_OPTION_CHARS,
} from './askUser'
import { askUserQuestionTool } from './askTool'

afterEach(() => {
  resetPendingQuestions()
})

describe('ask_user_question · 参数收窄', () => {
  it('丢掉空问题与空选项，id 重新编号', () => {
    const questions = normalizeQuestions([
      { question: '  用哪个数据集？  ', options: [{ label: ' A ' }, { label: '  ' }, {}] },
      { question: '   ' },
      {
        header: ' 口径 ',
        question: '按什么口径算？',
        options: [{ label: 'GMV', description: '含退款' }],
      },
    ])

    expect(questions).toHaveLength(2)
    expect(questions[0]).toMatchObject({
      id: 'q1',
      question: '用哪个数据集？',
      multiSelect: false,
      options: [{ label: 'A' }],
    })
    expect(questions[1]).toMatchObject({
      id: 'q2',
      header: '口径',
      question: '按什么口径算？',
      options: [{ label: 'GMV', description: '含退款' }],
    })
  })

  it('超过上限的问题与选项都截断，长标签也截断', () => {
    const questions = normalizeQuestions(
      Array.from({ length: MAX_QUESTIONS + 2 }, (_, index) => ({
        question: `问题 ${index}`,
        options: Array.from({ length: MAX_OPTIONS + 3 }, (_, o) => ({ label: `选项 ${o}` })),
      })),
    )
    const long = normalizeQuestions([{ question: 'x', options: [{ label: 'y'.repeat(200) }] }])

    expect(questions).toHaveLength(MAX_QUESTIONS)
    expect(questions[0].options).toHaveLength(MAX_OPTIONS)
    expect(long[0].options[0].label.length).toBeLessThanOrEqual(MAX_OPTION_CHARS)
  })

  it('没有选项时 multi_select 没有意义（强制单选）', () => {
    const [free, withOptions] = normalizeQuestions([
      { question: '随便说说', multi_select: true },
      { question: '选一个', multi_select: true, options: [{ label: 'A' }, { label: 'B' }] },
    ])
    expect(free.multiSelect).toBe(false)
    expect(withOptions.multiSelect).toBe(true)
  })

  it('非数组 / 乱七八糟的输入不炸，收成空数组', () => {
    expect(normalizeQuestions(undefined)).toEqual([])
    expect(normalizeQuestions('nope')).toEqual([])
    expect(normalizeQuestions([null, 42, {}])).toEqual([])
  })
})

describe('ask_user_question · 回答收窄', () => {
  const questions = normalizeQuestions([
    { question: '用哪个数据集？', options: [{ label: 'A' }, { label: 'B' }] },
    { question: '备注' },
  ])

  it('丢掉不属于本问题的选项与问题 id', () => {
    const answers = normalizeAnswers(questions, [
      { questionId: 'q1', selected: ['A', '不存在', 'B'] },
      { questionId: 'q9', selected: ['A'] },
      { questionId: 'q2', selected: [], custom: '按上周口径' },
    ])

    // 单选只留第一枚有效值；q9 不属于这次提问，整条丢掉。
    expect(answers).toEqual([
      { questionId: 'q1', selected: ['A'] },
      { questionId: 'q2', selected: [], custom: '按上周口径' },
    ])
  })

  it('多选可以留多个；什么都没选也没有自定义 = 没回答', () => {
    const [multi] = normalizeQuestions([
      { question: '要哪些列', multi_select: true, options: [{ label: 'A' }, { label: 'B' }] },
    ])
    expect(
      normalizeAnswers([multi], [{ questionId: 'q1', selected: ['A', 'B'] }])[0].selected,
    ).toEqual(['A', 'B'])
    expect(normalizeAnswers(questions, [{ questionId: 'q1', selected: [] }])).toEqual([])
  })
})

describe('ask_user_question · 通道', () => {
  it('提问挂起 → 回答回到同一次调用；未回答前一直在列表里', async () => {
    const promise = askUser('call-1', normalizeQuestions([{ question: '用哪个？' }]))

    expect(findPendingQuestion('call-1')).toBeDefined()
    expect(pendingQuestions().map((question) => question.id)).toEqual(['call-1'])

    answerQuestion('call-1', [{ questionId: 'q1', selected: [], custom: '用 A' }])

    await expect(promise).resolves.toEqual([{ questionId: 'q1', selected: [], custom: '用 A' }])
    expect(findPendingQuestion('call-1')).toBeUndefined()
  })

  it('取消把它解析成 null，并清空列表', async () => {
    const first = askUser('call-1', normalizeQuestions([{ question: '用哪个？' }]))
    const second = askUser('call-2', normalizeQuestions([{ question: '按什么口径？' }]))

    expect(cancelPendingQuestions()).toBe(2)
    await expect(first).resolves.toBeNull()
    await expect(second).resolves.toBeNull()
    expect(pendingQuestions()).toEqual([])
  })

  it('同一个调用重复提问时，先前那次按取消处理', async () => {
    const first = askUser('call-1', normalizeQuestions([{ question: '第一版' }]))
    const second = askUser('call-1', normalizeQuestions([{ question: '第二版' }]))

    await expect(first).resolves.toBeNull()
    answerQuestion('call-1', [{ questionId: 'q1', selected: [], custom: '好' }])
    await expect(second).resolves.toEqual([{ questionId: 'q1', selected: [], custom: '好' }])
  })

  it('对不存在的 id 回答是静默忽略（取消之后迟到的点击不该炸）', () => {
    expect(() => answerQuestion('nope', [])).not.toThrow()
  })
})

describe('ask_user_question · 工具本身', () => {
  it('回答之后把问题与答案一起回给模型', async () => {
    const running = askUserQuestionTool.execute!('call-7', {
      questions: [{ question: '用哪个数据集？', options: [{ label: '订单' }, { label: '流量' }] }],
    }) as Promise<{ content: unknown[]; details: unknown }>

    answerQuestion('call-7', [{ questionId: 'q1', selected: ['订单'] }])
    const result = await running

    expect(result.details).toMatchObject({
      questions: [{ id: 'q1', question: '用哪个数据集？' }],
      answers: [{ questionId: 'q1', selected: ['订单'] }],
    })
    expect(JSON.stringify(result.content)).toContain('订单')
  })

  it('没有可问的问题直接报错（不返回一个空答案）', async () => {
    await expect(askUserQuestionTool.execute!('call-8', { questions: [] })).rejects.toThrow(
      '没有问题可问',
    )
  })

  it('被取消时报错，而不是假装答过', async () => {
    const running = askUserQuestionTool.execute!('call-9', {
      questions: [{ question: '要不要落地这批改动？' }],
    }) as Promise<unknown>

    cancelPendingQuestions()

    await expect(running).rejects.toThrow('用户没有回答')
  })
})

describe('ask_user_question · 计时等待', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('到点就把这一轮放掉：解析成 null，并从列表里移除', async () => {
    vi.useFakeTimers()
    const promise = askUser('c1', normalizeQuestions([{ question: '用哪个？' }]), {
      timeoutMs: 1000,
    })
    expect(findPendingQuestion('c1')?.deadline).toBeGreaterThan(0)

    vi.advanceTimersByTime(1000)

    await expect(promise).resolves.toBeNull()
    expect(findPendingQuestion('c1')).toBeUndefined()
  })

  it('聚焦暂停：暂停期间不过期，恢复后接着走', async () => {
    vi.useFakeTimers()
    const promise = askUser('c2', normalizeQuestions([{ question: '用哪个？' }]), {
      timeoutMs: 1000,
    })

    vi.advanceTimersByTime(600)
    pauseQuestion('c2')
    expect(pendingQuestions()[0]?.paused).toBe(true)

    // 暂停后过上十分钟也不该过期
    vi.advanceTimersByTime(600_000)
    expect(findPendingQuestion('c2')).toBeDefined()

    resumeQuestion('c2')
    expect(pendingQuestions()[0]?.deadline).toBeGreaterThan(0)
    vi.advanceTimersByTime(400)

    await expect(promise).resolves.toBeNull()
  })

  it('「慢慢回答」：不再计时，一直等着', async () => {
    vi.useFakeTimers()
    const promise = askUser('c3', normalizeQuestions([{ question: '用哪个？' }]), {
      timeoutMs: 1000,
    })

    keepWaiting('c3')
    expect(pendingQuestions()[0]?.deadline).toBeNull()

    vi.advanceTimersByTime(600_000)
    expect(findPendingQuestion('c3')).toBeDefined()

    // 仍然可以被回答
    answerQuestion('c3', [{ questionId: 'q1', selected: [], custom: '好了' }])
    await expect(promise).resolves.toEqual([{ questionId: 'q1', selected: [], custom: '好了' }])
  })

  it('回答之后定时器要清掉（否则测试与进程都留着它）', async () => {
    vi.useFakeTimers()
    const promise = askUser('c4', normalizeQuestions([{ question: '用哪个？' }]), {
      timeoutMs: 1000,
    })
    answerQuestion('c4', [{ questionId: 'q1', selected: [], custom: 'A' }])
    await promise
    expect(vi.getTimerCount()).toBe(0)
  })

  it('工具等满默认时长后报错（不是一直挂着）', async () => {
    vi.useFakeTimers()
    const running = askUserQuestionTool.execute!('c5', {
      questions: [{ question: '要不要落地？' }],
    }) as Promise<unknown>

    vi.advanceTimersByTime(ASK_TIMEOUT_MS)

    await expect(running).rejects.toThrow('用户没有回答')
  })
})
