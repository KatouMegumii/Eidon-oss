import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { ProcessGroup } from './ProcessGroup'
import { policyFor } from '../../lib/ai/stepDisplay'
import { summarizeMembers, type GroupMember } from '../../lib/ai/processGroups'
import type { ProcessGroupInfo } from '../../lib/ai/transcriptFlow'

/**
 * 组体的滚动几何（照 DSH 的 `useProcessScroll`）。
 *
 * jsdom 不会真的滚动、`ResizeObserver` 也只是个空壳（见 `test/setup.ts`），
 * 所以这里把两者都换成可控的：自己定义 `scrollHeight / clientHeight`，
 * 自己抓 RO 回调手动触发 —— 断言的正是"内容长高时贴不贴底"。
 */

type Callback = () => void
let resizeCallback: Callback | null = null

beforeEach(() => {
  resizeCallback = null
  ;(globalThis as unknown as Record<string, unknown>)['ResizeObserver'] = class {
    constructor(callback: Callback) {
      resizeCallback = callback
    }
    observe() {}
    disconnect() {}
  }
})

const member = (index: number): GroupMember => ({
  itemId: 'a1',
  blockIndex: index,
  kind: 'tool',
  text: '',
  tool: {
    id: `c${index}`,
    name: 'get_dataset_profile',
    args: {},
    status: 'running',
    resultText: '',
  },
  preparing: false,
})

function groupOf(count = 1): ProcessGroupInfo {
  const members = Array.from({ length: count }, (_, index) => member(index))
  return {
    id: 'g1',
    turnId: 'u1',
    members,
    summary: summarizeMembers(members),
    closed: false,
    grouped: true,
  }
}

/** 给组体定一份几何：jsdom 的 `scrollTop` setter 会按 scrollHeight-clientHeight 夹取。 */
function setGeometry(element: HTMLElement, scrollHeight: number, clientHeight = 400) {
  Object.defineProperty(element, 'clientHeight', { configurable: true, value: clientHeight })
  Object.defineProperty(element, 'scrollHeight', { configurable: true, value: scrollHeight })
  return element
}

const openGroup = () => {
  render(<ProcessGroup group={groupOf(3)} policy={policyFor('standard')} />)
  fireEvent.click(screen.getByRole('button', { name: /正在|已完成|调用工具|读取数据/ }))
  return document.querySelector('.step-group__body') as HTMLElement
}

describe('组体跟随底部', () => {
  it('读者在底部时，内容长高会贴底', () => {
    const body = setGeometry(openGroup(), 1000)
    body.scrollTop = 600 // 贴底（1000 - 400）
    fireEvent.scroll(body)

    // 新的一行进来：内容长到 1400
    setGeometry(body, 1400)
    resizeCallback?.()

    // jsdom 不夹取 scrollTop，React 那边写的是 scrollHeight；真实浏览器会夹到
    // 1400 - 400。这里断言"到底"这个与实现无关的口径。
    expect(body.scrollTop).toBeGreaterThanOrEqual(1400 - 400)
  })

  it('读者自己往上滚之后，内容再长也不把他拽回去', () => {
    const body = setGeometry(openGroup(), 1000)
    body.scrollTop = 600
    fireEvent.scroll(body)

    body.scrollTop = 100
    fireEvent.scroll(body) // 读者手势：离底

    setGeometry(body, 1800)
    resizeCallback?.()

    expect(body.scrollTop).toBe(100)
  })

  it('滚回底部后恢复跟随', () => {
    const body = setGeometry(openGroup(), 1000)
    body.scrollTop = 100
    fireEvent.scroll(body)

    body.scrollTop = 600 // 回到贴底
    fireEvent.scroll(body)

    setGeometry(body, 1400)
    resizeCallback?.()

    expect(body.scrollTop).toBeGreaterThanOrEqual(1400 - 400)
  })
})

describe('组体渐隐', () => {
  it('上下都还能滚时，两道渐隐都在', () => {
    const body = setGeometry(openGroup(), 1000)
    body.scrollTop = 100
    fireEvent.scroll(body)

    expect(body).toHaveAttribute('data-scroll-up', 'true')
    expect(body).toHaveAttribute('data-scroll-down', 'true')
  })

  it('内容装得下时不出渐隐', () => {
    const body = setGeometry(openGroup(), 300, 400)
    body.scrollTop = 0
    fireEvent.scroll(body)

    expect(body).not.toHaveAttribute('data-scroll-up')
    expect(body).not.toHaveAttribute('data-scroll-down')
  })

  it('滚到最底：只剩上方渐隐', () => {
    const body = setGeometry(openGroup(), 1000)
    body.scrollTop = 600
    fireEvent.scroll(body)

    expect(body).toHaveAttribute('data-scroll-up', 'true')
    expect(body).not.toHaveAttribute('data-scroll-down')
  })
})

describe('开合过渡', () => {
  it('收起要等过渡走完才 hidden（不是点一下就没了）', () => {
    vi.useFakeTimers()
    try {
      render(<ProcessGroup group={groupOf(2)} policy={policyFor('standard')} />)
      const header = screen.getByRole('button', { name: /正在|已完成|调用工具|读取数据/ })
      const body = () => document.querySelector('.step-group__body') as HTMLElement

      fireEvent.click(header) // 展开
      act(() => {
        vi.advanceTimersByTime(400)
      })
      expect(body().hasAttribute('hidden')).toBe(false)

      fireEvent.click(header) // 收起
      // 动画中：仍然可见（高度在过渡）
      expect(body().hasAttribute('hidden')).toBe(false)

      act(() => {
        vi.advanceTimersByTime(400)
      })
      expect(body().hasAttribute('hidden')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})
