import { describe, expect, it, beforeEach, vi } from 'vitest'
import { act, render, waitFor } from '@testing-library/react'
import { useRef, type CSSProperties } from 'react'
import { beginLayoutAnim, endLayoutAnim, resetLayoutAnim } from '../../lib/layoutAnim'
import { useColumnWidth } from './useColumnWidth'
import { resolveContentWidth } from '../../lib/ai/conversationWidth'

/**
 * 外壳动画那一程，正文宽要**跟着栏宽连续走**（用户 2026-11-16："动画完成后会抖一下"）：
 * 不重渲染整段 markdown，只改 `.agent__body` 上那一个变量；断点跨档才提交一次状态。
 */
function Probe() {
  const ref = useRef<HTMLDivElement>(null)
  const columnWidth = useColumnWidth(ref, null)
  return (
    <div
      ref={ref}
      data-testid="agent"
      /* 与 `AgentWindow` 一样把 React 那份写到 `.agent` 行内；`.agent__body` 上的
         命令式那份才是动画期间的覆盖。两层的先后顺序就是下面那条用例要钉的。 */
      style={
        {
          '--agent-content-width': `${resolveContentWidth(columnWidth, null)}px`,
        } as CSSProperties
      }
    >
      <div className="agent__body">
        <div className="agent__column" />
      </div>
    </div>
  )
}

/** 给这一份 DOM 一个假的 clientWidth（jsdom 量不到布局）。 */
function stubWidth(el: HTMLElement, width: number) {
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: width })
}

const originalRemove = CSSStyleDeclaration.prototype.removeProperty

// 只在这里清：`afterEach` 里清会撞上还挂着的探针（组件已卸载前的那一次通知）。
beforeEach(() => resetLayoutAnim())

describe('useColumnWidth · 动画期间正文宽跟随', () => {
  it('动画期间只改变量、不靠 React：每帧跟着栏宽走', async () => {
    const view = render(<Probe />)
    const agent = view.getByTestId('agent')
    const body = agent.querySelector<HTMLElement>('.agent__body')!
    stubWidth(agent, 600)

    await act(async () => {
      beginLayoutAnim()
    })
    await waitFor(() => expect(body.style.getPropertyValue('--agent-content-width')).toBe('552px'))

    // 栏变宽：下一帧跟上（浏览器重排文字，React 一次都不跑）。默认口径 = clamp(0.64 列宽, 680, 920)。
    stubWidth(agent, 900)
    await waitFor(() => expect(body.style.getPropertyValue('--agent-content-width')).toBe('680px'))
  })

  it('动画结束：**先**把 React 那份写成最终宽，**再**撤命令式那份（撤的那一刻不能是上个断点的宽）', async () => {
    const view = render(<Probe />)
    const agent = view.getByTestId('agent')
    const body = agent.querySelector<HTMLElement>('.agent__body')!
    stubWidth(agent, 600)

    await act(async () => {
      beginLayoutAnim()
    })
    await waitFor(() => expect(body.style.getPropertyValue('--agent-content-width')).toBe('552px'))

    // 最后一帧落到 500（不是一个断点值）：React 那份此刻还是 600 那一档
    stubWidth(agent, 500)
    const remove = vi.spyOn(CSSStyleDeclaration.prototype, 'removeProperty')
    const seen: string[] = []
    remove.mockImplementation(function (this: CSSStyleDeclaration, prop: string) {
      if (prop === '--agent-content-width') seen.push(agent.style.getPropertyValue(prop))
      return Reflect.apply(originalRemove, this, [prop]) as string
    })
    try {
      await act(async () => {
        endLayoutAnim()
      })
    } finally {
      remove.mockRestore()
    }

    // 撤覆盖的那一刻，`.agent` 行内已经是最终值（500 − 48 = 452），不是 552
    expect(seen).toContain('452px')
    expect(body.style.getPropertyValue('--agent-content-width')).toBe('')
    expect(agent.style.getPropertyValue('--agent-content-width')).toBe('452px')
  })

  it('动画结束：清掉命令式那一份，交回 React（值一样，画面不跳）', async () => {
    const view = render(<Probe />)
    const agent = view.getByTestId('agent')
    const body = agent.querySelector<HTMLElement>('.agent__body')!
    stubWidth(agent, 600)

    await act(async () => {
      beginLayoutAnim()
    })
    await waitFor(() => expect(body.style.getPropertyValue('--agent-content-width')).not.toBe(''))

    await act(async () => {
      endLayoutAnim()
    })
    await waitFor(() => expect(body.style.getPropertyValue('--agent-content-width')).toBe(''))
  })
})
