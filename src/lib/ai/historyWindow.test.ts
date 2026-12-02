import { describe, it, expect } from 'vitest'
import type { ChatItem } from './transcript'
import {
  HISTORY_PAGE,
  JUMP_PAGE,
  coverPageStart,
  previousPageStart,
  tailPageStart,
} from './historyWindow'

const item = (role: ChatItem['role'], index = 0): ChatItem => ({
  id: `${role}-${index}`,
  index,
  role,
  text: '',
  thinking: '',
  streaming: false,
  error: null,
  stopped: false,
  tools: [],
})

/** `turns` 轮、每轮 `perTurn` 条（第一条是用户消息）。 */
const conversation = (turns: number, perTurn = 2): ChatItem[] =>
  Array.from({ length: turns }).flatMap((_, t) =>
    Array.from({ length: perTurn }).map((__, i) =>
      item(i === 0 ? 'user' : 'assistant', t * perTurn + i),
    ),
  )

describe('历史分页：照 DSH paginate 的消息数口径', () => {
  it('一页至少 50 条且至少 2 轮，切在轮次起点', () => {
    // 60 轮 × 2 条 = 120 条。
    const items = conversation(60)
    const from = tailPageStart(items)

    // 尾部 52 条（26 轮）才是"50 条 + 2 轮"的第一个切点：再往前一条就只剩 50 条
    // 但会少一个轮次起点？不 —— 50 条的那个切点已经满足下限，所以 52 是正确的。
    expect(items.length - from).toBe(52)
    expect(items[from].role).toBe('user')
    // 再往前一页同样按这个口径切（68 条里取 52 条）。
    expect(previousPageStart(items, from)).toBe(16)
  })

  it('历史不足一页时返回 0（不切）', () => {
    expect(tailPageStart(conversation(10))).toBe(0)
    expect(tailPageStart([])).toBe(0)
  })

  it('单页最多 500 条 —— 极长的一轮切在轮中间（上限优先）', () => {
    // 1 轮 = 1 条用户消息 + 900 条助手消息。
    const items = [
      item('user', 0),
      ...Array.from({ length: 900 }, (_, i) => item('assistant', i + 1)),
    ]
    const from = tailPageStart(items)

    expect(items.length - from).toBe(HISTORY_PAGE.maxMessages)
    // 切点落在轮中间是允许的：这正是"按轮分页"做不到的事。
    expect(items[from].role).toBe('assistant')
  })

  it('start 为 0 时再往前还是 0（没有负数下标）', () => {
    expect(previousPageStart(conversation(3), 0)).toBe(0)
    expect(previousPageStart(conversation(3), -5)).toBe(0)
  })

  it('end 超过数组长度按全长算（窗口起点被截断时安全）', () => {
    const items = conversation(60)
    expect(previousPageStart(items, 999)).toBe(tailPageStart(items))
  })
})

describe('跳转补页：等价 DSH 的 loadThrough', () => {
  it('一页一页往前，直到覆盖目标轮', () => {
    const items = conversation(200) // 400 条
    const tail = tailPageStart(items)
    const target = 10 // 目标在第 6 轮开头（下标 10 = 第 6 轮用户消息）
    const from = coverPageStart(items, tail, target)

    expect(from).toBeLessThanOrEqual(target)
  })

  it('目标已经在窗口里就一页都不补（DSH：baseSeq <= seq 直接返回）', () => {
    const items = conversation(200)
    const tail = tailPageStart(items)
    expect(coverPageStart(items, tail, items.length - 1)).toBe(tail)
  })

  it('跳转页比普通页大（minMessages 200）', () => {
    expect(JUMP_PAGE.minMessages).toBe(200)
    expect(JUMP_PAGE.minTurns).toBe(HISTORY_PAGE.minTurns)
    expect(JUMP_PAGE.maxMessages).toBe(HISTORY_PAGE.maxMessages)

    // 200 轮 × 2 条 = 400 条；普通页只回 52 条，跳转页至少要 200 条。
    const items = conversation(200)
    const normal = tailPageStart(items)
    const jump = previousPageStart(items, items.length, JUMP_PAGE)
    expect(items.length - normal).toBe(52)
    expect(items.length - jump).toBeGreaterThanOrEqual(200)
  })
})
