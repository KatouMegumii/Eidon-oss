import { useCallback, useEffect, useRef } from 'react'
import { beginLayoutAnim, endLayoutAnim } from './layoutAnim'
import { SHELL_PANE_ANIM } from './shellMotion'

/**
 * Hybrid animation helpers — WAAPI for transitions that must reliably
 * replay (route changes, expand/collapse, popovers).
 *
 * Rules (per architecture decision):
 *   React            = state / source of truth
 *   CSS              = resting visual states + micro-interactions
 *   WAAPI            = the transition BETWEEN states, never the resting state
 *
 * Every animation: keeps its Animation instance, cancels the previous one
 * before starting a new one, cleans up on unmount, handles rapid toggles,
 * respects prefers-reduced-motion, and removes its effect after completion
 * (no persistent fill: 'forwards' — CSS resting state takes over).
 */

const EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)'
const DURATION = 180

/** 侧栏收起 / 展开的时长（ms）：CSS 那边的 `--dur-180` 必须与它同值（守卫钉住）。 */
export const SIDEBAR_ANIM_MS = DURATION

export type AnimOptions = {
  duration?: number
  easing?: string
}

/** True when the user (or a spurious WKWebView match) requests less motion. */
export function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  } catch {
    return false
  }
}

function useAnimationRef<T extends HTMLElement = HTMLElement>() {
  const ref = useRef<T | null>(null)
  const animRef = useRef<Animation | null>(null)

  // Clean up the running animation on unmount.
  useEffect(() => {
    return () => {
      animRef.current?.cancel()
      animRef.current = null
    }
  }, [])

  /**
   * Cancel any in-flight animation, then run `el.animate(...)`.
   *
   * 2026-11-10：这里动的大多是 width / max-height（每帧重排），所以开一条就记进
   * `lib/layoutAnim` 的"正在改布局"信号 —— 信号开着时，画布与对话列宽**不再由 observer
   * 驱动 React**（否则 180ms 里多跑十来次整树重渲染，体感就是"所有展开收起都卡卡的"）。
   * 收尾必须两条路都调 `endLayoutAnim`：正常走完与被取消都会落到 `finished.finally`，
   * 少调一次就会永远冻结那几个观察者。
   */
  const run = useCallback((el: T, keyframes: Keyframe[], opts: KeyframeAnimationOptions) => {
    animRef.current?.cancel()
    beginLayoutAnim()
    const anim = el.animate(keyframes, opts)
    animRef.current = anim
    // After completion: clear the effect so CSS resting state takes over.
    // `finished` 在某些实现 / 测试桩里可能缺（或不返回 Promise）—— 那就**当场放掉信号**，
    // 绝不能让"正在改布局"永远开着：那样画布与对话列宽会永久不再跟随尺寸。
    if (anim.finished && typeof anim.finished.finally === 'function') {
      anim.finished
        .catch(() => {})
        .finally(() => {
          endLayoutAnim()
          if (animRef.current === anim) animRef.current = null
        })
    } else {
      endLayoutAnim()
      if (animRef.current === anim) animRef.current = null
    }
    return anim
  }, [])

  return { ref, run }
}

/** Fade-only entrance for route pages — replayed when `deps` change.
 * Pure opacity (no translate) per UX decision: 直接渐隐渐显. */
export function useRouteEnterAnim<T extends HTMLElement>(
  deps: unknown[],
  opts: AnimOptions & { enabled?: boolean } = {},
) {
  const ref = useRef<T | null>(null)
  const duration = prefersReducedMotion() ? 0 : (opts.duration ?? DURATION)

  useEffect(() => {
    const el = ref.current
    if (!el || opts.enabled === false) return
    /* 纯 opacity **不进** `lib/layoutAnim` 的"正在改布局"信号：那样对话列宽与画布缩放
       会白停 160ms、跟着重渲染（换页时表现为对话栏抖一下，2026-11-16）。 */
    const anim = el.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration,
      easing: opts.easing ?? EASE,
    })
    return () => anim.cancel()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return ref
}

/** Whole-tree slide + fade — animates the sidebar project list between
 * visible and hidden with a subtle slide direction that reads as
 * collapse/expand rather than a flat crossfade. On collapse the list
 * slides UP into the header (translateY -8px) while fading out; on expand
 * it slides DOWN from the header while fading in. Uses transform, not
 * size — the list keeps its flex space so the sidebar's three-section
 * layout stays perfectly stable throughout the animation. */
export function useTreeFadeAnim(
  open: boolean,
  { duration = DURATION, easing = EASE }: AnimOptions = {},
) {
  const { ref, run } = useAnimationRef<HTMLDivElement>()
  const dur = prefersReducedMotion() ? 0 : duration
  const firstRender = useRef(true)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (firstRender.current) {
      firstRender.current = false
      el.style.opacity = open ? '' : '0'
      el.style.transform = open ? '' : 'translateY(-8px)'
      return
    }
    run(
      el,
      [
        {
          opacity: open ? 0 : 1,
          transform: open ? 'translateY(-8px)' : 'translateY(0)',
        },
        {
          opacity: open ? 1 : 0,
          transform: open ? 'translateY(0)' : 'translateY(-8px)',
        },
      ],
      { duration: dur, easing, fill: 'both' },
    ).onfinish = () => {
      el.style.opacity = open ? '' : '0'
      el.style.transform = open ? '' : 'translateY(-8px)'
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, duration, easing, dur, run])

  return ref
}

/** Sidebar collapse/expand — animates width and border-right between the
 * natural size and 0. WAAPI-driven because plain CSS transitions have
 * historically been unreliable in WKWebView. Padding is intentionally
 * NOT animated: with `min-width` on the inner content the padding stays
 * constant while the outer aside shrinks, so text/buttons keep their
 * shape and get clipped by overflow:hidden — visually a "reveal /
 * cover" motion instead of a squeeze/re-wrap.
 *
 * @param open      true = sidebar expanded, false = collapsed
 * @param openWidth the expanded width in px (default 224)
 */
export function useSidebarCollapseAnim(
  open: boolean,
  openWidth: number = 224,
  {
    duration = DURATION,
    easing = EASE,
    onFinish,
    /** 跑不跑这段宽度动画。默认跟外壳总开关（2026-11-16 起开回）；用例可显式指定。 */
    animate = SHELL_PANE_ANIM,
  }: AnimOptions & { onFinish?: () => void; animate?: boolean } = {},
) {
  const { ref, run } = useAnimationRef<HTMLElement>()
  const dur = prefersReducedMotion() ? 0 : duration
  const firstRender = useRef(true)
  const lastOpen = useRef(open)

  useEffect(() => {
    const el = ref.current
    if (!el) return

    // Resting styles the animation ends on — used both for first-mount
    // jump and as the post-animation state clear. Expanded resting uses
    // the openWidth (user-draggable) instead of leaving width blank, so
    // custom widths persist without the animation snapping back to CSS
    // default.
    const applyResting = () => {
      el.style.width = open ? `${openWidth}px` : '0px'
      el.style.borderRightWidth = open ? '' : '0px'
    }

    if (firstRender.current) {
      firstRender.current = false
      applyResting()
      lastOpen.current = open
      return
    }

    // Only run the collapse/expand animation when `open` FLIPS. When
    // only `openWidth` changed (user dragging the splitter), snap to the
    // new width directly — animating every mousemove would feel laggy.
    if (open === lastOpen.current) {
      applyResting()
      return
    }
    lastOpen.current = open

    /* 关掉（或系统开了"减弱动态效果"）→ **瞬间到位**，但仍要发 `onFinish`：
       外壳靠它关掉"正在动画"那个窗口，不发就会一直卡在"动画中"的判定上。 */
    if (!animate) {
      applyResting()
      onFinish?.()
      return
    }

    const fromWidth = open ? 0 : openWidth
    const toWidth = open ? openWidth : 0
    const fromBorder = open ? 0 : 1
    const toBorder = open ? 1 : 0

    const anim = run(
      el,
      [
        {
          width: `${fromWidth}px`,
          borderRightWidth: `${fromBorder}px`,
        },
        {
          width: `${toWidth}px`,
          borderRightWidth: `${toBorder}px`,
        },
      ],
      { duration: dur, easing, fill: 'both' },
    )
    // 收尾只跑一次（finish 与 cancel 可能都来）：`onFinish` 是外壳用来关掉
    // "正在动画"窗口的 —— 它必须跟着**这次真实的动画**结束，而不是另一只同名的钟
    // （2026-11-06：两处各写一个 180ms，谁改了时长都会脱钩）。
    let settled = false
    const settle = () => {
      if (settled) return
      settled = true
      // Commit the resting inline styles BEFORE cancelling so there's
      // no one-frame flash to the CSS default value.
      applyResting()
      // Cancel the animation so its fill:both "hold" state stops
      // overriding subsequent inline `width` writes — without this, the
      // next drag would seem to only affect the stage (since sidebar's
      // width would still be pinned by the finished animation).
      anim.cancel()
      onFinish?.()
    }
    anim.onfinish = settle
    // 被下一次翻转取消（连点两下）时**不**回调：那一次没有"结束"，新动画会自己收尾。
    // 真没人接（元素被卸载）时由外壳的兜底计时器关窗口。
    anim.oncancel = () => {
      settled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, openWidth, duration, easing, dur, run])

  return ref
}

/** Expand/collapse a container between its closed state and real content height.
 * Mounting jumps straight to the resting state — no replay animation, **including
 * under StrictMode** (see `prevOpen` below).
 * `replay` increments on whole-tree expand: pages that ARE open replay the
 * 0→N expand animation; pages that are closed stay closed (no forced
 * expand — the user's per-project collapsed state is preserved). The list
 * is display:none while the tree is collapsed, so closed pages don't need a
 * separate animation. */
export function useCollapseAnim(
  open: boolean,
  replay = 0,
  { duration = DURATION, easing = EASE }: AnimOptions = {},
) {
  const { ref, run } = useAnimationRef<HTMLDivElement>()
  const dur = prefersReducedMotion() ? 0 : duration
  /**
   * 上一次**真的**是哪个状态（`null` = 还没跑过）。
   *
   * 这里不能用 `firstRender` 那种布尔：`app/main.tsx` 把应用包在 `StrictMode` 里，
   * 挂载时 effect 会连跑两次 —— 第一次把标记消费掉，第二次就落进"开合"分支，
   * 于是**一挂载就播一遍 0 → 内容高**的展开动画。用户 2026-11-09 报的
   * "从组件切图层的时候会有动画"就是它：图层面板每次切页签都会重新挂载。
   * `CollapsibleSection` 2026-10-13 修的是同一个坑（那时是"重新选中时先展开再收起"），
   * 这是第二处 —— 判据统一成"**只有状态真的变了才播**"。
   */
  const prevOpen = useRef<boolean | null>(null)
  const lastReplay = useRef(0)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const first = prevOpen.current === null
    const changed = !first && prevOpen.current !== open
    prevOpen.current = open

    // 挂载（含 StrictMode 的第二拍）：直接落位，不播动画。
    if (first) {
      el.style.maxHeight = open ? '' : '0px'
      el.style.opacity = open ? '' : '0'
      lastReplay.current = replay
      return
    }
    if (replay !== lastReplay.current) {
      lastReplay.current = replay
      // Whole-tree expand:
      //   - open pages   → replay the 0→N expand animation (visible)
      //   - closed pages → jump to closed (unseen during collapse, and
      //     preserved after expand — no forced expand, no state drift)
      if (!open) {
        el.style.maxHeight = '0px'
        el.style.opacity = '0'
        return
      }
      const target = el.scrollHeight
      run(
        el,
        [
          { maxHeight: '0px', opacity: 0 },
          { maxHeight: `${target}px`, opacity: 1 },
        ],
        { duration: dur, easing, fill: 'both' },
      ).onfinish = () => {
        el.style.maxHeight = ''
        el.style.opacity = ''
      }
      return
    }
    // 状态没变（StrictMode 的第二次执行、或其它无关重渲染）：停在原地。
    // 少了这一条，挂载/重跑就会"从 0 再长一遍"。
    if (!changed) return
    const target = open ? el.scrollHeight : 0
    // Animate from the CURRENT visual state (0 ↔ scrollHeight) so rapid
    // toggles don't jump.
    const from = open ? 0 : el.scrollHeight
    const anim = run(
      el,
      [
        { maxHeight: `${from}px`, opacity: open ? 0 : 1 },
        { maxHeight: `${target}px`, opacity: open ? 1 : 0 },
      ],
      { duration: dur, easing, fill: 'both' },
    )
    const rest = () => {
      // Resting state: CSS owns the final look — clear inline styles so
      // content can regrow freely (no stale max-height lock).
      // **必须先 cancel()**：`fill: 'both'` 会把最后一帧（一个像素值）一直挂在元素上，
      // 光清 inline style 是清不掉它的。表现就是"内容后来变高了还被裁在旧高度"
      // —— 2026-10-19 用户报侧栏项目子项被压成一条线，就是这个。
      anim.cancel()
      el.style.maxHeight = open ? '' : '0px'
      el.style.opacity = open ? '' : '0'
    }
    // 只挂 onfinish：它**只在自然跑完时**触发。不要挂 `finished`——
    // `run()` 会先 cancel 上一个动画，那次 cancel 同样会让 finished 落地，
    // 而它的闭包里是**旧的 open**，会把新动画的起始状态冲掉。
    anim.onfinish = rest
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, duration, easing, dur, run, replay])

  return ref
}

/** Popover / menu entrance — scale + fade from the anchor corner. */
export function usePopoverEnterAnim<T extends HTMLElement>(
  deps: unknown[],
  opts: AnimOptions = {},
) {
  const { ref, run } = useAnimationRef<T>()
  const duration = prefersReducedMotion() ? 0 : (opts.duration ?? DURATION)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    run(
      el,
      [
        { opacity: 0, transform: 'scale(0.96) translate(-4px, -4px)' },
        { opacity: 1, transform: 'scale(1) translate(0, 0)' },
      ],
      { duration, easing: opts.easing ?? EASE },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return ref
}
