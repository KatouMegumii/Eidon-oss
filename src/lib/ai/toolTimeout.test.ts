/**
 * 单工具超时的契约（2026-11-12）。
 *
 * 这里钉的是三件容易做错的事：① 快的调用原样透传（不引入延迟、不改结果）；
 * ② 挂住的调用**到点就放**，错误里说得清是谁、等了多久；③ 明确不限时的工具不许被包
 * （`ask_user_question` 要等人两分钟，被 60 秒砍掉就成了 bug）。
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { Type } from 'typebox'
import type { EidonTool } from './tools'
import { DEFAULT_TOOL_TIMEOUT_MS, withToolTimeout } from './toolTimeout'

const tool = (over: Partial<EidonTool> = {}): EidonTool => ({
  name: 'slow_tool',
  label: '慢工具',
  description: '测试用',
  parameters: Type.Object({}),
  permission: 'auto',
  execute: async () => ({ content: [{ type: 'text', text: 'ok' }], details: {} }),
  ...over,
})

afterEach(() => {
  vi.useRealTimers()
})

describe('withToolTimeout', () => {
  it('很快返回：结果原样透传', async () => {
    const wrapped = withToolTimeout(tool())
    const result = await wrapped.execute!('c1', {})
    expect(result.content).toEqual([{ type: 'text', text: 'ok' }])
  })

  it('挂住不返回：到点报错，理由说清是谁、等了多久', async () => {
    vi.useFakeTimers()
    const hang = tool({
      name: 'list_pages',
      label: '列出页面',
      execute: () => new Promise(() => {}),
    })

    const running = withToolTimeout(hang).execute!('c1', {})
    const settled = expect(running).rejects.toThrow('列出页面 超过 60 秒没有返回')
    vi.advanceTimersByTime(DEFAULT_TOOL_TIMEOUT_MS)
    await settled
  })

  it('自己带了时限的按自己的来', async () => {
    vi.useFakeTimers()
    const hang = tool({ timeoutMs: 5_000, execute: () => new Promise(() => {}) })

    const running = withToolTimeout(hang).execute!('c1', {})
    const settled = expect(running).rejects.toThrow('超过 5 秒没有返回')
    vi.advanceTimersByTime(5_000)
    await settled
  })

  it('timeoutMs: null 的工具不许被包（等人回答不算挂住）', async () => {
    const waiting = tool({ name: 'ask_user_question', timeoutMs: null })
    const wrapped = withToolTimeout(waiting)
    // 连 execute 都是同一个函数引用：没有多包一层
    expect(wrapped.execute).toBe(waiting.execute)
  })

  it('返回之后定时器要清掉（否则一地残留）', async () => {
    vi.useFakeTimers()
    const wrapped = withToolTimeout(tool())
    await wrapped.execute!('c1', {})
    expect(vi.getTimerCount()).toBe(0)
  })

  it('没有 execute 的工具原样返回', () => {
    const bare = tool({ execute: undefined })
    expect(withToolTimeout(bare)).toBe(bare)
  })
})
