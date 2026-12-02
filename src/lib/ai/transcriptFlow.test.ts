import { describe, it, expect } from 'vitest'
import { buildFlow, buildTurnProcess, type FlowEntry } from './transcriptFlow'
import type { ChatBlock, ChatItem, TurnUsage, ToolCardView } from './transcript'

const usage = (over: Partial<TurnUsage> = {}): TurnUsage => ({
  calls: 1,
  input: 10,
  output: 20,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 30,
  cost: 0,
  models: ['m'],
  durationMs: 1_200,
  ...over,
})

const tool = (id: string, name: string, over: Partial<ToolCardView> = {}): ToolCardView => ({
  id,
  name,
  args: {},
  status: 'ok',
  resultText: '',
  ...over,
})

const item = (over: Partial<ChatItem> = {}): ChatItem => ({
  id: 'i',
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

/** 由块反推那几个平铺字段 —— 真实链路里 `transcript.ts` 就是这么填的。 */
const withBlocks = (blocks: ChatBlock[], over: Partial<ChatItem> = {}): ChatItem => {
  const thinking = blocks
    .filter((b): b is Extract<ChatBlock, { kind: 'thinking' }> => b.kind === 'thinking')
    .map((b) => b.text)
    .join('')
  const text = blocks
    .filter((b): b is Extract<ChatBlock, { kind: 'text' }> => b.kind === 'text')
    .map((b) => b.text)
    .join('')
  const tools = blocks
    .filter((b): b is Extract<ChatBlock, { kind: 'tool' }> => b.kind === 'tool')
    .map((b) => b.tool)
  return item({ thinking, text, tools, blocks, ...over })
}

const flow = (items: ChatItem[], stepGrouping: 'collapsed' | 'history' | 'none' = 'collapsed') =>
  buildFlow(items, buildTurnProcess(items, false), { stepGrouping })

const kinds = (entries: FlowEntry[]) => entries.map((entry) => entry.kind)

describe('buildFlow 切段', () => {
  it('思考与工具进同一个组，正文在组外', () => {
    const items = [
      item({ id: 'u1', role: 'user', text: '问' }),
      withBlocks(
        [
          { kind: 'thinking', text: '想一下' },
          { kind: 'tool', tool: tool('c1', 'get_dataset_profile') },
          { kind: 'text', text: '答' },
        ],
        { id: 'a1', turnUsage: usage() },
      ),
    ]
    const [turn] = flow(items)

    expect(kinds(turn.entries)).toEqual(['user', 'header', 'group', 'message'])
    const group = turn.entries.find((entry) => entry.kind === 'group')
    if (group?.kind !== 'group') throw new Error('缺少组')
    expect(group.group.members).toHaveLength(2)
    expect(group.group.members[0]?.kind).toBe('reasoning')
    expect(group.group.members[1]?.kind).toBe('tool')
    // 轮已闭合 ⇒ 组头读作完成态
    expect(group.group.closed).toBe(true)
    expect(group.group.summary.counts).toEqual([{ kind: 'read', count: 1 }])
  })

  it('组跨消息延续：中间那几条没有正文时不切开', () => {
    const items = [
      item({ id: 'u1', role: 'user' }),
      withBlocks([{ kind: 'tool', tool: tool('c1', 'get_dataset_profile') }], { id: 'a1' }),
      withBlocks([{ kind: 'tool', tool: tool('c2', 'list_pages') }], { id: 'a2' }),
      withBlocks([{ kind: 'text', text: '答' }], { id: 'a3', turnUsage: usage() }),
    ]
    const [turn] = flow(items)

    // 每条助手消息都留一个零高的尾巴（页脚/错误/改动卡片的落点），所以消息行有三条
    expect(kinds(turn.entries)).toEqual([
      'user',
      'header',
      'group',
      'message',
      'message',
      'message',
    ])
    const group = turn.entries.find((entry) => entry.kind === 'group')
    if (group?.kind !== 'group') throw new Error('缺少组')
    // 两个工具来自两条不同的消息，仍是同一组
    expect(group.group.members.map((member) => member.itemId)).toEqual(['a1', 'a2'])
    // 只有最后那条带正文
    expect(
      turn.entries
        .filter((entry) => entry.kind === 'message')
        .map((entry) => (entry.kind === 'message' ? entry.text : '')),
    ).toEqual(['', '', '答'])
  })

  it('正文把组切开：一条消息里「正文 → 工具 → 正文」就是两段', () => {
    const items = [
      item({ id: 'u1', role: 'user' }),
      withBlocks(
        [
          { kind: 'text', text: '先说一句' },
          { kind: 'tool', tool: tool('c1', 'apply_canvas_patch') },
          { kind: 'text', text: '再说一句' },
        ],
        { id: 'a1', turnUsage: usage() },
      ),
    ]
    const [turn] = flow(items)

    expect(kinds(turn.entries)).toEqual(['user', 'header', 'message', 'group', 'message'])
    const messages = turn.entries.filter((entry) => entry.kind === 'message')
    expect(messages.map((entry) => (entry.kind === 'message' ? entry.text : ''))).toEqual([
      '先说一句',
      '再说一句',
    ])
    // 页脚只挂在最后一段上
    expect(messages.map((entry) => (entry.kind === 'message' ? entry.footer : false))).toEqual([
      false,
      true,
    ])
  })

  it('跑完的轮：组封口；还在跑的轮：组保持运行态', () => {
    const running = [
      item({ id: 'u1', role: 'user' }),
      withBlocks(
        [{ kind: 'tool', tool: tool('c1', 'get_dataset_profile', { status: 'running' }) }],
        {
          id: 'a1',
          streaming: true,
        },
      ),
    ]
    const [turn] = buildFlow(running, buildTurnProcess(running, true), {
      stepGrouping: 'collapsed',
    })
    const group = turn.entries.find((entry) => entry.kind === 'group')
    if (group?.kind !== 'group') throw new Error('缺少组')
    expect(group.group.closed).toBe(false)
    expect(group.group.summary.running).toBe('read')
    expect(group.group.members[0]?.preparing).toBe(true)
  })

  it('失败会把组封口，错误挂在消息那一段上', () => {
    const items = [
      item({ id: 'u1', role: 'user' }),
      withBlocks([{ kind: 'tool', tool: tool('c1', 'get_dataset_profile') }], { id: 'a1' }),
      withBlocks([{ kind: 'text', text: '答' }], { id: 'a2', error: 'boom', turnUsage: usage() }),
    ]
    const [turn] = flow(items)

    const messages = turn.entries.filter((entry) => entry.kind === 'message')
    const answer = messages.find((entry) => entry.kind === 'message' && entry.text === '答')
    if (answer?.kind !== 'message') throw new Error('缺少正文')
    expect(answer.error).toBe(true)
    expect(answer.footer).toBe(true)
  })

  it('只有工具、没有正文的消息：页脚仍然有落点', () => {
    const items = [
      item({ id: 'u1', role: 'user' }),
      withBlocks([{ kind: 'tool', tool: tool('c1', 'get_dataset_profile') }], {
        id: 'a1',
        turnUsage: usage(),
      }),
    ]
    const [turn] = flow(items)
    const messages = turn.entries.filter((entry) => entry.kind === 'message')
    expect(messages).toHaveLength(1)
    expect(messages[0]?.kind === 'message' && messages[0].text).toBe('')
    expect(messages[0]?.kind === 'message' && messages[0].footer).toBe(true)
  })
})

describe('buildFlow 轮级组头', () => {
  it('纯正文的轮也出组头 —— 它同时是"本轮结束"的分隔线', () => {
    const items = [
      item({ id: 'u1', role: 'user' }),
      item({ id: 'a1', text: '答', turnUsage: usage() }),
    ]
    const [turn] = flow(items)
    expect(kinds(turn.entries)).toEqual(['user', 'header', 'message'])
    // 可折叠性由 hasProcess 决定（渲染层据此把组头画成静态的）
    expect(turn.info.hasProcess).toBe(false)
  })
})

describe('buildFlow 档位', () => {
  const items = [
    item({ id: 'u1', role: 'user' }),
    withBlocks([{ kind: 'tool', tool: tool('c1', 'get_dataset_profile') }], { id: 'a1' }),
    withBlocks([{ kind: 'text', text: '答' }], { id: 'a2', turnUsage: usage() }),
  ]

  it('collapsed：一律收进组头', () => {
    const [turn] = flow(items, 'collapsed')
    const group = turn.entries.find((entry) => entry.kind === 'group')
    expect(group?.kind === 'group' && group.group.grouped).toBe(true)
  })

  it('none / history（已结束的轮）：history 收，none 不收', () => {
    const [history] = flow(items, 'history')
    const historyGroup = history.entries.find((entry) => entry.kind === 'group')
    expect(historyGroup?.kind === 'group' && historyGroup.group.grouped).toBe(true)

    const [none] = flow(items, 'none')
    const noneGroup = none.entries.find((entry) => entry.kind === 'group')
    expect(noneGroup?.kind === 'group' && noneGroup.group.grouped).toBe(false)
  })

  it('history 档下运行中的轮摊开（grouped=false）', () => {
    const running = [
      item({ id: 'u1', role: 'user' }),
      withBlocks(
        [{ kind: 'tool', tool: tool('c1', 'get_dataset_profile', { status: 'running' }) }],
        {
          id: 'a1',
          streaming: true,
        },
      ),
    ]
    const [turn] = buildFlow(running, buildTurnProcess(running, true), { stepGrouping: 'history' })
    const group = turn.entries.find((entry) => entry.kind === 'group')
    expect(group?.kind === 'group' && group.group.grouped).toBe(false)
  })
})

describe('buildFlow 窗口边界', () => {
  it('窗口从一轮中间开始时，不把 assistant 当成用户消息', () => {
    // 这一轮没有用户消息（它在前一页里），`TurnProcessInfo.id` 退回第一条 assistant
    const items = [
      item({ id: 'a1' }),
      withBlocks([{ kind: 'tool', tool: tool('c1', 'get_dataset_profile') }], {
        id: 'a2',
        turnUsage: usage(),
      }),
    ]
    const [turn] = flow(items)
    expect(kinds(turn.entries)).not.toContain('user')
  })
})

describe('buildFlow 兜底', () => {
  it('没有 blocks 的老 item 按「思考 → 工具 → 正文」造一份', () => {
    const items = [
      item({ id: 'u1', role: 'user' }),
      item({
        id: 'a1',
        thinking: '想',
        tools: [tool('c1', 'get_dataset_profile')],
        text: '答',
        turnUsage: usage(),
      }),
    ]
    const [turn] = flow(items)
    expect(kinds(turn.entries)).toEqual(['user', 'header', 'group', 'message'])
    const group = turn.entries.find((entry) => entry.kind === 'group')
    if (group?.kind !== 'group') throw new Error('缺少组')
    expect(group.group.members).toHaveLength(2)
  })
})

describe('答完的提问：自成一类，不进过程组', () => {
  const asked = (over: Partial<ToolCardView> = {}) =>
    tool('c2', 'ask_user_question', {
      details: {
        questions: [{ id: 'q1', question: '用哪个数据集？' }],
        answers: [{ questionId: 'q1', selected: ['订单'] }],
      },
      ...over,
    })

  it('前面的组先封口，再落一条 answer，后面的正文照旧', () => {
    const items = [
      item({ id: 'u1', role: 'user', text: '问' }),
      withBlocks(
        [
          { kind: 'tool', tool: tool('c1', 'list_datasets') },
          { kind: 'tool', tool: asked() },
          { kind: 'text', text: '好' },
        ],
        { id: 'a1', turnUsage: usage() },
      ),
    ]
    const [turn] = flow(items)

    expect(kinds(turn.entries)).toEqual(['user', 'header', 'group', 'answer', 'message'])
    const answer = turn.entries.find((entry) => entry.kind === 'answer')
    if (answer?.kind !== 'answer') throw new Error('缺少回答条目')
    expect(answer.tool.id).toBe('c2')

    const group = turn.entries.find((entry) => entry.kind === 'group')
    if (group?.kind !== 'group') throw new Error('缺少组')
    expect(group.group.members).toHaveLength(1)
    expect(group.group.closed).toBe(true)
  })

  it('没答成的提问仍留在组里（错误那一行还能点开看原因）', () => {
    const items = [
      item({ id: 'u1', role: 'user', text: '问' }),
      withBlocks([{ kind: 'tool', tool: asked({ status: 'error', resultText: '用户没有回答' }) }], {
        id: 'a1',
        turnUsage: usage(),
      }),
    ]
    const [turn] = flow(items)

    expect(kinds(turn.entries)).not.toContain('answer')
    expect(kinds(turn.entries)).toEqual(['user', 'header', 'group', 'message'])
  })
})
