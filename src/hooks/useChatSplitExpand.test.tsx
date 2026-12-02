import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { useChatSplitExpand } from './useChatSplitExpand'
import { isLayoutAnimating, resetLayoutAnim } from '../lib/layoutAnim'

/**
 * 「对话 | 页面 | 产物」那一屏的两趟展开（用户 2026-11-09："目前都没有动画，
 * 和已有动画拉起，帮我补上"）。
 *
 * 2026-11-16 改了结构：**只给对话栏写 keyframes**，编辑区那一栏仍然 `flex:1`。
 * 之前两栏各写一段显式 px，而整宽里还夹着 1px 的 `<Splitter/>` ——
 * 动画期间宽度和 = 整宽（不含缝）、静止态 = 整宽 − 缝，收尾差 1px，
 * 画布 fit 因此重算、又按 0 宽的视口居中一次，用户看到的就是"向内缩一下"。
 *
 * 所以这里钉两件事：
 * 1. 只有对话栏一条动画（编辑区跟着 flex 走，终态天然等于静止态）；
 * 2. 交给画布的目标宽度 `toPage` = **整宽 − 对话 − 缝**，与静止态逐像素一致。
 *
 * jsdom 没有 WAAPI，这里把 `Element.prototype.animate` 换成探针，按真实调用参数断言；
 * 真机（WKWebView）上跑的是同一组 keyframes。
 */

interface Captured {
  keyframes: Keyframe[]
  options: KeyframeAnimationOptions
}

let calls: Captured[] = []

/** jsdom 本来就没有 WAAPI，这里登记一下原值，用完还原。 */
const originalAnimate = (Element.prototype as { animate?: unknown }).animate
function setAnimate(value: unknown) {
  ;(Element.prototype as { animate?: unknown }).animate = value
}

beforeEach(() => {
  calls = []
  // jsdom 没有 WAAPI：换成探针
  setAnimate(
    vi.fn(function (this: Element, keyframes: unknown, options: unknown) {
      calls.push({
        keyframes: keyframes as Keyframe[],
        options: options as KeyframeAnimationOptions,
      })
      return { onfinish: null, cancel: vi.fn(), finished: Promise.resolve() }
    }),
  )
})

afterEach(() => {
  setAnimate(originalAnimate)
  resetLayoutAnim()
})

function Probe({
  width,
  exposeCollapse = false,
  animate,
}: {
  width: number
  exposeCollapse?: boolean
  /** 不传 = 走产品默认（`SHELL_PANE_ANIM`；2026-11-16 起开着）；用例可按需显式关掉。 */
  animate?: boolean
}) {
  const { expanded, setExpanded, playCollapse, anim, splitRef, chatRef } = useChatSplitExpand(
    width,
    false,
    animate === undefined ? {} : { animate },
  )
  if (exposeCollapse) {
    ;(globalThis as { __collapse?: () => Promise<void> }).__collapse = playCollapse
  }
  return (
    <div ref={splitRef} data-testid="split">
      <div ref={chatRef} data-testid="chat" />
      <div data-testid="page" />
      <button type="button" onClick={() => setExpanded(!expanded)}>
        切换
      </button>
      <span data-testid="from">{anim ? `${anim.fromChat}/${anim.toPage}` : 'idle'}</span>
    </div>
  )
}

describe('对话 / 页面 那一屏的展开动画（用户 2026-11-09）', () => {
  it('展开：只动对话 320 → 整宽；编辑区不写 keyframes，目标是 0', () => {
    render(<Probe width={320} />)
    const split = screen.getByTestId('split')
    // jsdom 没有布局：把整宽钉成 1200
    Object.defineProperty(split, 'clientWidth', { configurable: true, value: 1200 })

    fireEvent.click(screen.getByRole('button', { name: '切换' }))

    expect(calls, '只给对话栏写 width：编辑区是 flex:1，自己不写').toHaveLength(1)
    expect(calls[0].keyframes).toEqual([{ width: '320px' }, { width: '1200px' }])
    // 与侧栏 / 产物栏同一条动画：180ms、同一条缓动、fill both（动画期间盖住静止态）
    expect(calls[0].options.duration).toBe(180)
    expect(calls[0].options.easing).toBe('cubic-bezier(0.25, 0.1, 0.25, 1)')
    expect(calls[0].options.fill).toBe('both')
    // 对话整屏 = 编辑区收到 0
    expect(screen.getByTestId('from').textContent).toBe('320/0')
  })

  it('收起：对话 整宽 → 320；编辑区目标 = 整宽 − 对话 − 1px 缝', () => {
    render(<Probe width={320} />)
    const split = screen.getByTestId('split')
    Object.defineProperty(split, 'clientWidth', { configurable: true, value: 1200 })

    fireEvent.click(screen.getByRole('button', { name: '切换' })) // 展开
    calls = []
    fireEvent.click(screen.getByRole('button', { name: '切换' })) // 收起

    expect(calls).toHaveLength(1)
    expect(calls[0].keyframes).toEqual([{ width: '1200px' }, { width: '320px' }])
    // 静止态那条缝也占位置 —— 画布目标宽度必须是 879，不是 880
    expect(screen.getByTestId('from').textContent).toBe('1200/879')
  })

  it('没有 WAAPI / reduced-motion：直接换状态，不许报错也不许卡住', () => {
    // 模拟 jsdom 的真实情况
    setAnimate(undefined)
    render(<Probe width={320} />)
    const split = screen.getByTestId('split')
    Object.defineProperty(split, 'clientWidth', { configurable: true, value: 1200 })

    fireEvent.click(screen.getByRole('button', { name: '切换' }))
    expect(screen.getByTestId('from').textContent).toBe('idle')
    // 状态是真翻过去的（不是"动画没跑、状态也没变"）
    fireEvent.click(screen.getByRole('button', { name: '切换' }))
    act(() => {})
    expect(screen.getByTestId('from').textContent).toBe('idle')
  })

  /**
   * 这两条钉的是**信号不漏**：动画期间 ResizeObserver 不许驱动 React（画布重渲染 / 对话列宽重排），
   * 而"漏放一次"就会把两个观察者永久冻住 —— 那种 bug 只在真机上表现为"画布不跟着放了"，
   * 单测不钉就只能靠肉眼。
   */
  it('展开动画期间占用「正在改布局」信号，走完释放', () => {
    // 探针把每次 animate 的返回值也存下来，才能拿到 onfinish 驱动"走完"
    const made: { onfinish: (() => void) | null }[] = []
    setAnimate(
      vi.fn(function (this: Element, keyframes: unknown, options: unknown) {
        calls.push({
          keyframes: keyframes as Keyframe[],
          options: options as KeyframeAnimationOptions,
        })
        const anim = { onfinish: null as (() => void) | null, cancel: vi.fn() }
        made.push(anim)
        return anim
      }),
    )
    render(<Probe width={320} />)
    const split = screen.getByTestId('split')
    Object.defineProperty(split, 'clientWidth', { configurable: true, value: 1200 })
    expect(isLayoutAnimating()).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: '切换' }))
    expect(isLayoutAnimating(), '动画一开就要让观察者让位').toBe(true)

    // 对话那条走完 → 静止态接手、信号放掉
    act(() => made[0]?.onfinish?.())
    expect(isLayoutAnimating()).toBe(false)
  })

  it('卸载（cleanup）也释放信号：漏放会把画布 / 对话列宽的观察者永久冻住', () => {
    const { unmount } = render(<Probe width={320} />)
    const split = screen.getByTestId('split')
    Object.defineProperty(split, 'clientWidth', { configurable: true, value: 1200 })
    fireEvent.click(screen.getByRole('button', { name: '切换' }))
    expect(isLayoutAnimating()).toBe(true)
    unmount()
    expect(isLayoutAnimating(), '卸载时那条动画被 cancel，信号必须跟着放掉').toBe(false)
  })

  /**
   * 入场与收尾（用户 2026-11-10："点击产物打开……都没有动画，希望从任何地方触发都有"）。
   *
   * 这两趟的根因是**路由挂载 / 卸载**：从会话页点产物 = 四栏那一屏刚挂载（没有状态翻转可插值），
   * 关掉 = 它整个卸载（没机会播）。所以入场补一趟 layout effect、收尾补一个 `playCollapse()`
   * 让调用方 `await` 完再 navigate。
   */
  it('挂载就播入场：对话 整宽 → width，编辑区的目标 = 整宽 − 对话 − 缝', () => {
    // 入场这一趟发生在**挂载那一刻**（layout effect），所以整宽必须在那之前就可量 ——
    // 与真机一致（layout effect 跑时布局已算好）。jsdom 里用原型上的 getter 模拟。
    const desc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get: () => 1200,
    })
    try {
      render(<Probe width={320} />)
      const intro = calls[0]
      expect(intro, '挂载时应当有一段动画').toBeTruthy()
      expect(intro.keyframes).toEqual([{ width: '1200px' }, { width: '320px' }])
      // 入场终点也要按静止态（含 1px 缝）给画布目标宽度
      expect(screen.getByTestId('from').textContent).toBe('1200/879')
    } finally {
      if (desc) Object.defineProperty(HTMLElement.prototype, 'clientWidth', desc)
      else Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth')
    }
  })

  it('playCollapse：走一趟收起（width → 整宽），动画走完才 resolve', async () => {
    const made: { onfinish: (() => void) | null }[] = []
    setAnimate(
      vi.fn(function (this: Element, keyframes: unknown, options: unknown) {
        calls.push({
          keyframes: keyframes as Keyframe[],
          options: options as KeyframeAnimationOptions,
        })
        const anim = { onfinish: null as (() => void) | null, cancel: vi.fn() }
        made.push(anim)
        return anim
      }),
    )
    render(<Probe width={320} exposeCollapse />)
    const split = screen.getByTestId('split')
    Object.defineProperty(split, 'clientWidth', { configurable: true, value: 1200 })

    let resolved = false
    let pending: Promise<void> = Promise.resolve()
    act(() => {
      pending = (globalThis as { __collapse?: () => Promise<void> }).__collapse!()
      void pending.then(() => {
        resolved = true
      })
    })
    const collapse = calls[calls.length - 1]
    expect(collapse.keyframes).toEqual([{ width: '320px' }, { width: '1200px' }])
    // 还没走完：不许提前放行（否则跳转早于动画，屏幕上就是"啪"一下没了）。
    // 必须**先让微任务跑干净**再看 —— 直接同步断言的话，"立即 resolve"那种实现也能混过去。
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(resolved, '动画没走完就 resolve 了：跳转会早于收起动画').toBe(false)
    act(() => made[made.length - 1]?.onfinish?.())
    await act(async () => {
      await pending
    })
    expect(resolved).toBe(true)
  })

  it('playCollapse：量不到整宽 / 已在整屏时**立即** resolve（不能让调用方卡住）', async () => {
    render(<Probe width={320} exposeCollapse />)
    // jsdom 里 clientWidth 是 0 → 这一趟跑不起来
    await expect((globalThis as { __collapse?: () => Promise<void> }).__collapse!()).resolves.toBe(
      undefined,
    )
  })

  it('显式关掉（`animate: false`）时：状态照翻，但**一趟都不跑**', () => {
    // 总开关关着（或局部传 false）时就是这条行为 —— 2026-11-10 那次"先止血"用的就是它。
    // 产品默认现在是开着的：第一条用例不传 `animate`，已经钉住"默认会跑动画"。
    render(<Probe width={320} animate={false} />)
    const split = screen.getByTestId('split')
    Object.defineProperty(split, 'clientWidth', { configurable: true, value: 1200 })
    calls = []

    fireEvent.click(screen.getByRole('button', { name: '切换' }))
    expect(calls, '开关关着就不许有 WAAPI 调用').toHaveLength(0)
    // 状态本身照旧翻转（静止态由 CSS / 行内宽度负责）：切一次就是"对话整屏"
    expect(screen.getByTestId('from').textContent).toBe('idle')
  })
})

/**
 * 对话栏收起 / 恢复（用户 2026-11-19："再点一下会话就把会话栏关掉"）。
 *
 * 与预览那一趟的区别就在这里：预览**不**把终点宽交给画布（画布保持原样），
 * 收起 / 恢复必须交 —— 动画期间 ResizeObserver 被冻住，画布得先按终态算好 fit，
 * 否则走完才重算一次，用户看到的就是"先收空间、画布再缩一下"。
 */
describe('对话栏收起（用户 2026-11-19）', () => {
  function ClosedProbe({ closed }: { closed: boolean }) {
    const { anim, splitRef, chatRef } = useChatSplitExpand(320, false, { closed })
    return (
      <div ref={splitRef} data-testid="split">
        <div ref={chatRef} data-testid="chat" />
        <span data-testid="anim">
          {anim ? `${anim.fromChat}/${anim.toChat}/${anim.pageTarget}` : 'idle'}
        </span>
      </div>
    )
  }

  it('收起：对话 320 → 0，画布目标 = **整宽**（这一屏只剩画板 + 产物栏）', () => {
    const { rerender } = render(<ClosedProbe closed={false} />)
    const split = screen.getByTestId('split')
    Object.defineProperty(split, 'clientWidth', { configurable: true, value: 1200 })

    rerender(<ClosedProbe closed />)

    expect(calls).toHaveLength(1)
    expect(calls[0].keyframes).toEqual([{ width: '320px' }, { width: '0px' }])
    // 1200 − 0 − 0：收起后编辑区吃满，没有那条 1px 缝
    expect(screen.getByTestId('anim').textContent).toBe('320/0/1200')
  })

  it('恢复：对话 0 → 320，画布目标 = 整宽 − 对话 − 1px 缝', () => {
    const { rerender } = render(<ClosedProbe closed />)
    const split = screen.getByTestId('split')
    Object.defineProperty(split, 'clientWidth', { configurable: true, value: 1200 })

    rerender(<ClosedProbe closed={false} />)

    expect(calls).toHaveLength(1)
    expect(calls[0].keyframes).toEqual([{ width: '0px' }, { width: '320px' }])
    expect(screen.getByTestId('anim').textContent).toBe('0/320/879')
  })
})
