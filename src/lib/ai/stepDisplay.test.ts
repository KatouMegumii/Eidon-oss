import { describe, it, expect, vi } from 'vitest'
import {
  DEFAULT_STEP_DISPLAY,
  STEP_DISPLAY_KEY,
  policyFor,
  readStepDisplay,
  writeStepDisplay,
} from './stepDisplay'

const storage = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    data,
  }
}

describe('policyFor', () => {
  it('四档的四个布尔照 DSH', () => {
    expect(policyFor('compact', 'completion')).toMatchObject({
      foldCompletedTurns: true,
      stepGrouping: 'collapsed',
      liveProcessDetail: false,
      settledReasoningPreview: false,
    })
    expect(policyFor('standard', 'completion')).toMatchObject({
      foldCompletedTurns: true,
      stepGrouping: 'collapsed',
      liveProcessDetail: true,
      settledReasoningPreview: true,
    })
    expect(policyFor('detailed', 'completion')).toMatchObject({
      foldCompletedTurns: true,
      stepGrouping: 'history',
      liveProcessDetail: true,
    })
    expect(policyFor('verbose', 'completion')).toMatchObject({
      foldCompletedTurns: false,
      stepGrouping: 'none',
      liveProcessDetail: false,
      settledReasoningPreview: true,
    })
  })

  it('同一个输入返回同一个对象（memo 比较靠它）', () => {
    expect(policyFor('standard', 'completion')).toBe(policyFor('standard', 'completion'))
    expect(policyFor('standard', 'completion')).not.toBe(policyFor('standard', 'next-input'))
  })
})

describe('偏好持久化', () => {
  it('没存过就是默认（标准 + 回答结束后）', () => {
    expect(readStepDisplay(storage())).toEqual(DEFAULT_STEP_DISPLAY)
  })

  it('能读回写进去的值', () => {
    const store = storage()
    writeStepDisplay({ mode: 'detailed', timing: 'next-input' }, store)
    expect(store.data.get(STEP_DISPLAY_KEY)).toContain('detailed')
    expect(readStepDisplay(store)).toEqual({ mode: 'detailed', timing: 'next-input' })
  })

  it('坏值 / 半截值回落默认档', () => {
    expect(readStepDisplay(storage({ [STEP_DISPLAY_KEY]: 'not json' }))).toEqual(
      DEFAULT_STEP_DISPLAY,
    )
    expect(readStepDisplay(storage({ [STEP_DISPLAY_KEY]: 'null' }))).toEqual(DEFAULT_STEP_DISPLAY)
    expect(readStepDisplay(storage({ [STEP_DISPLAY_KEY]: '{"mode":"nope"}' }))).toEqual(
      DEFAULT_STEP_DISPLAY,
    )
    // 只有 mode 是好的：时机回落默认
    expect(readStepDisplay(storage({ [STEP_DISPLAY_KEY]: '{"mode":"verbose"}' }))).toEqual({
      mode: 'verbose',
      timing: 'completion',
    })
  })

  it('存储抛错（隐私模式）不炸，也不影响本次选择', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
    }
    expect(readStepDisplay(broken)).toEqual(DEFAULT_STEP_DISPLAY)
    expect(() => writeStepDisplay({ mode: 'verbose', timing: 'completion' }, broken)).not.toThrow()
  })
})

describe('store', () => {
  it('改档位 / 收起时机都会落盘，再读回来就是新值', async () => {
    vi.resetModules()
    const { useStepDisplayStore } = await import('../../store/stepDisplayStore')
    useStepDisplayStore.getState().setMode('verbose')
    expect(useStepDisplayStore.getState().mode).toBe('verbose')
    expect(readStepDisplay(window.localStorage).mode).toBe('verbose')

    useStepDisplayStore.getState().setTiming('next-input')
    expect(readStepDisplay(window.localStorage).timing).toBe('next-input')

    // 复位，别影响同文件的其它用例
    useStepDisplayStore.getState().setMode('standard')
    useStepDisplayStore.getState().setTiming('completion')
  })
})
