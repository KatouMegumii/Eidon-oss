import { describe, expect, it, beforeEach } from 'vitest'
import { act, render, waitFor } from '@testing-library/react'
import { useRef, useState, type ReactNode } from 'react'
import { beginLayoutAnim, endLayoutAnim, resetLayoutAnim } from '../../lib/layoutAnim'
import { fitScale } from '../../lib/pageEditor/canvas'
import { useViewportScale, viewportWidthOf } from './useViewportScale'

/**
 * 画布的两段式（用户 2026-11-16 选："容器先走、内容再落位"）：
 * 外壳展开 / 收起那一程**不算缩放**（视口宽度每帧都在变，算了就是一顿一顿地放大）；
 * 揭示那一趟按外壳写下的**目标宽度**算一次（内容整趟都是最终大小 / 最终位置）；
 * 动画走完才给视口挂 `data-settle`，让 `.canvas` / `.paper-frame` 的 transform 用 160ms 过渡落位。
 */
function Probe({ wrap }: { wrap?: (node: ReactNode) => ReactNode } = {}) {
  const ref = useRef<HTMLDivElement>(null)
  const scaleRef = useRef(1)
  const [scale, setScale] = useState(1)
  useViewportScale({
    viewportRef: ref,
    width: 1200,
    height: 840,
    zoomMode: 'fit',
    preview: false,
    scaleRef,
    onScale: setScale,
    dropAnchor: () => {},
  })
  const vp = (
    <div ref={ref} data-testid="vp" data-scale={scale.toFixed(4)}>
      <div className="canvas" />
      <div className="paper-frame" />
    </div>
  )
  return <>{wrap ? wrap(vp) : vp}</>
}

function stubViewport(el: HTMLElement, width: number, height: number) {
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: width })
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: height })
}

beforeEach(() => resetLayoutAnim())

describe('useViewportScale · 两段式落位', () => {
  it('动画期间不重算缩放；走完才挂 data-settle 并落位', async () => {
    const view = render(<Probe />)
    const vp = view.getByTestId('vp')
    stubViewport(vp, 400, 800)

    await act(async () => {
      beginLayoutAnim()
    })
    // 容器在这一程里变宽了 —— 但画布不跟着算（这条路由 RO 触发，jsdom 里不会跑；
    // 断言的是"动画期间连 effect 重跑都不改值"）。
    stubViewport(vp, 1200, 800)
    expect(vp.getAttribute('data-settle')).toBeNull()

    await act(async () => {
      endLayoutAnim()
    })
    await waitFor(() => expect(vp.getAttribute('data-settle')).toBe('true'))
    await waitFor(() => expect(vp.dataset['scale']).toBe(fitScale(1200, 800, 1200, 840).toFixed(4)))

    // 过渡窗口过后摘掉标记：之后的变化不再带过渡。
    await waitFor(() => expect(vp.getAttribute('data-settle')).toBeNull(), { timeout: 2000 })
  })

  it('揭示那一趟：按目标宽度算缩放（视口现在只有 0 宽也不用兜底值）', async () => {
    const view = render(<Probe wrap={(node) => <div data-width-target="1200">{node}</div>} />)
    const vp = view.getByTestId('vp')
    // 揭示刚开始：编辑区那一栏实际还是 0 宽
    stubViewport(vp, 0, 800)

    await act(async () => {
      beginLayoutAnim()
    })

    expect(vp.dataset['scale']).toBe(fitScale(1200, 800, 1200, 840).toFixed(4))
  })

  it('收尾宽度与目标一致时不再 settle（否则就是用户看到的"向内缩一下"）', async () => {
    const view = render(<Probe wrap={(node) => <div data-width-target="1200">{node}</div>} />)
    const vp = view.getByTestId('vp')
    stubViewport(vp, 0, 800)

    await act(async () => {
      beginLayoutAnim()
    })
    const targetScale = vp.dataset['scale']
    expect(targetScale).toBe(fitScale(1200, 800, 1200, 840).toFixed(4))

    // 动画走完：静止态就是 1200 —— 目标与实测一致，不该再补一段落位过渡。
    stubViewport(vp, 1200, 800)
    await act(async () => {
      endLayoutAnim()
    })
    expect(vp.getAttribute('data-settle')).toBeNull()
    expect(vp.dataset['scale']).toBe(targetScale)
  })
})

describe('viewportWidthOf · 居中也要用目标宽度', () => {
  it('有目标宽度时用目标（外壳展开那一趟视口还没长到最终宽）', () => {
    const host = document.createElement('div')
    host.setAttribute('data-width-target', '900')
    const vp = document.createElement('div')
    Object.defineProperty(vp, 'clientWidth', { configurable: true, value: 60 })
    host.appendChild(vp)
    expect(viewportWidthOf(vp)).toBe(900)
  })

  it('没有 / 非法目标时退回实测宽度', () => {
    const vp = document.createElement('div')
    Object.defineProperty(vp, 'clientWidth', { configurable: true, value: 640 })
    expect(viewportWidthOf(vp)).toBe(640)

    const host = document.createElement('div')
    host.setAttribute('data-width-target', '0')
    host.appendChild(vp)
    expect(viewportWidthOf(vp)).toBe(640)

    host.setAttribute('data-width-target', 'nope')
    expect(viewportWidthOf(vp)).toBe(640)
  })
})
