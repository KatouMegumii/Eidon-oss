import { describe, it, expect } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { TooltipLayer } from './Tooltip'

/**
 * 全站悬停说明（`data-tooltip` → 挂 body 的 Base UI Tooltip，2026-11-04）。
 * 用法不变（元素上写属性），这里钉住开合的口径：指进来即出、离开即收、按下即收、
 * 按完文字变了再出、元素没了跟着收；说明挂在 body 上，不在按钮所在的容器里。
 */

function tip() {
  return document.querySelector<HTMLElement>('[role="tooltip"]')
}

/**
 * 等说明出来（第一次要懒加载 Base UI 那一块）。
 *
 * 3s 而不是默认 1s：整仓并行跑时，Base UI 那个 chunk 的首次加载 + 开合延迟会被 CPU
 * 抢成 1s 以上（2026-11-06 实测 1.6–2s）。这是**机器忙**，不是产品行为变了 ——
 * 单跑这个文件永远是几十毫秒。
 */
async function shown(text: string) {
  await waitFor(() => expect(tip()?.textContent).toBe(text), { timeout: 3000 })
  return tip()!
}

async function hidden() {
  await waitFor(() => expect(tip()).toBeNull())
}

function Copy() {
  const [copied, setCopied] = useState(false)
  return (
    <button type="button" data-tooltip={copied ? '已复制' : '复制'} onClick={() => setCopied(true)}>
      复制
    </button>
  )
}

describe('TooltipLayer', () => {
  it('指进来即出、挂在 body 上；指到别处即收', async () => {
    render(
      <>
        <div className="chrome" style={{ overflow: 'hidden' }}>
          <button type="button" data-tooltip="后退">
            ←
          </button>
        </div>
        <p>正文</p>
        <TooltipLayer />
      </>,
    )
    fireEvent.pointerOver(screen.getByText('←'))
    const bubble = await shown('后退')
    expect(bubble.closest('.chrome')).toBeNull()
    // 定位层在 body 下的 portal 节点里
    expect(bubble.parentElement?.parentElement?.parentElement).toBe(document.body)
    expect(bubble.parentElement?.getAttribute('data-side')).toBe('bottom')

    fireEvent.pointerOver(screen.getByText('正文'))
    await hidden()
  })

  it('指针离开窗口即收；空说明不出', async () => {
    render(
      <>
        <button type="button" data-tooltip="前进">
          →
        </button>
        <button type="button" data-tooltip="">
          空
        </button>
        <TooltipLayer />
      </>,
    )
    fireEvent.pointerOver(screen.getByText('→'))
    await shown('前进')
    fireEvent.mouseOut(screen.getByText('→'), { relatedTarget: null })
    await hidden()

    fireEvent.pointerOver(screen.getByText('空'))
    await act(() => new Promise((r) => setTimeout(r, 30)))
    expect(tip()).toBeNull()
  })

  it('按下即收；按完文字变了按新文字再出', async () => {
    render(
      <>
        <button type="button" data-tooltip="撤销">
          撤销
        </button>
        <Copy />
        <TooltipLayer />
      </>,
    )
    const undo = screen.getByText('撤销')
    fireEvent.pointerOver(undo)
    await shown('撤销')
    fireEvent.pointerDown(undo)
    fireEvent.click(undo)
    await hidden()
    // 还在同一个按钮里挪动：不重新出
    fireEvent.pointerOver(undo)
    await act(() => new Promise((r) => setTimeout(r, 30)))
    expect(tip()).toBeNull()

    const copy = screen.getByText('复制')
    fireEvent.pointerOver(copy)
    await shown('复制')
    fireEvent.pointerDown(copy)
    fireEvent.click(copy)
    await shown('已复制')
  })

  it('禁用的按钮也出（只发 mouseover 的内核）；子元素指进来算它的', async () => {
    render(
      <>
        <button type="button" disabled data-tooltip="完成查询后才可下一步">
          <span>下一步</span>
        </button>
        <TooltipLayer />
      </>,
    )
    fireEvent.mouseOver(screen.getByText('下一步'))
    await shown('完成查询后才可下一步')
  })

  it('元素被移出 DOM 即收；朝上长 / 左缘对齐按属性走', async () => {
    function Harness() {
      const [on, setOn] = useState(true)
      return (
        <>
          {on && (
            <button
              type="button"
              data-tooltip="1.2k tok"
              data-tooltip-side="top"
              data-tooltip-align="start"
              onClick={() => setOn(false)}
            >
              用量
            </button>
          )}
          <TooltipLayer />
        </>
      )
    }
    render(<Harness />)
    const pill = screen.getByText('用量')
    fireEvent.pointerOver(pill)
    const bubble = await shown('1.2k tok')
    expect(bubble.parentElement?.getAttribute('data-side')).toBe('top')
    expect(bubble.parentElement?.getAttribute('data-align')).toBe('start')
    fireEvent.click(pill)
    await hidden()
  })
})
