import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react'

/**
 * 「读到哪儿了」—— 对话正文保持阅读位置的唯一口径（用户 2026-11-09）。
 *
 * 为什么需要它：正文宽度一变（拖三栏的对话竖栏、拖正文两侧的把手、窗口变窄），
 * 整段 markdown 就重排，**换行位置全变**，下面的内容整体上下挪。浏览器的
 * scroll anchoring 能兜住这件事 —— 但应用内 WebView（WKWebView，Safari 内核）
 * **至今没有实现 scroll anchoring**，于是 scrollTop 原地不动、你正在读的那段跑掉了：
 * 用户原话"我在某个会话的位置，并不会停留在这个位置，而是会跳到一个别的位置"。
 *
 * 口径照 DSH：记**视口最上面那条消息**（`data-msg-id`）与它到容器顶边的偏移，
 * 重排之后把这条消息拉回同一个屏幕位置。**不是**记"距底多远"—— 距底法在
 * "上面的内容高度变了"时必然偏。
 *
 * 同一个锚点也负责补历史（`captureForSettle`）：那时是**上面新挂进来**一页消息，
 * 而且要盯 1.2s —— 图片 / 代码块会在之后几帧才把高度撑开。
 *
 * 维护时机：挂载、滚动停下（100ms 去抖）、指针按下（拖分隔条之前就记好）、
 * 每次宽度变化之后（对齐了再重记一次）。
 */

/** 视口里最上面那条消息 + 它到滚动容器顶边的距离（可以是负的：被滚出去一截）。 */
export interface ReadingAnchor {
  id: string
  offset: number
}

/** 补历史后继续钉住阅读位置的时长（图片 / 代码块晚到要留余量）。 */
const SETTLE_MS = 1200

/** 滚动停下多久之后重记锚点（滚动中每帧都量一遍没必要）。 */
const CAPTURE_DELAY = 100

/** 属性选择器里的引号 / 反斜杠。id 一般是 uuid，但别假设。 */
function quoteAttribute(value: string): string {
  return value.replace(/["\\]/g, '\\$&')
}

/**
 * 滚动容器里"最上面那条消息"。
 *
 * 按文档顺序取第一条**底边越过容器顶边**的 —— 也就是正卡在视口上沿的那条
 * （它可能已经滚出去一截，`offset` 因此会是负数，正好能在还原时保持不变）。
 */
export function topmostAnchor(el: HTMLElement): ReadingAnchor | null {
  const top = el.getBoundingClientRect().top
  for (const node of el.querySelectorAll<HTMLElement>('[data-msg-id]')) {
    const rect = node.getBoundingClientRect()
    if (rect.bottom > top) {
      const id = node.dataset.msgId
      if (!id) continue
      return { id, offset: rect.top - top }
    }
  }
  return null
}

/**
 * 把锚点消息拉回原来的屏幕位置；返回是否已经对齐。
 *
 * 找不到那条消息（被窗口分页卸掉了）就算"没法对齐"，调用方不要当成已对齐。
 */
export function restoreAnchor(el: HTMLElement, anchor: ReadingAnchor): boolean {
  const node = el.querySelector<HTMLElement>(`[data-msg-id="${quoteAttribute(anchor.id)}"]`)
  if (node === null) return false
  const delta = node.getBoundingClientRect().top - el.getBoundingClientRect().top - anchor.offset
  if (Math.abs(delta) < 0.5) return true
  el.scrollTop += delta
  return true
}

export function useReadingAnchor({
  scrollRef,
  widthKey,
  followRef,
}: {
  scrollRef: RefObject<HTMLElement | null>
  /** 正文宽度（px）：它一变就重排，要按锚点把阅读位置放回去。 */
  widthKey: number
  /** 正在跟底时为 true（最新消息常驻底部）—— 这时按底，不按锚点。 */
  followRef: RefObject<boolean>
}) {
  const anchorRef = useRef<ReadingAnchor | null>(null)
  /** 补历史的"继续钉住"窗口（0 = 不在钉）。 */
  const settleUntil = useRef(0)
  const settleTimer = useRef<number | null>(null)
  /** 上一次的正文宽度（null = 还没跑过）。 */
  const lastWidth = useRef<number | null>(null)
  const captureTimer = useRef<number | null>(null)

  /** 记一次"读到哪儿了"。 */
  const capture = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const next = topmostAnchor(el)
    if (next !== null) anchorRef.current = next
  }, [scrollRef])

  /** 把锚点消息拉回原来的屏幕位置；返回是否已经对齐。 */
  const apply = useCallback((): boolean => {
    const el = scrollRef.current
    const anchor = anchorRef.current
    if (!el || anchor === null) return true
    return restoreAnchor(el, anchor)
  }, [scrollRef])

  /** 丢掉锚点（换会话 / 用户自己接管了滚动）。 */
  const clear = useCallback(() => {
    anchorRef.current = null
    settleUntil.current = 0
    if (settleTimer.current !== null) {
      window.clearTimeout(settleTimer.current)
      settleTimer.current = null
    }
  }, [])

  /** 补历史前调用：记锚点，并在接下来 1.2s 里继续钉住。 */
  const captureForSettle = useCallback(() => {
    capture()
    settleUntil.current = Date.now() + SETTLE_MS
    if (settleTimer.current !== null) window.clearTimeout(settleTimer.current)
    settleTimer.current = window.setTimeout(() => {
      settleUntil.current = 0
      settleTimer.current = null
    }, SETTLE_MS)
  }, [capture])

  /**
   * 补历史那一帧：上面一下子多出一页消息，必须在**画之前**对齐 —— 等
   * ResizeObserver 就晚了（会先闪一下再跳回来）。所以这条 layout effect 不带依赖：
   * 每次提交都看一眼"还在钉吗"。
   */
  useLayoutEffect(() => {
    if (settleUntil.current > Date.now()) apply()
  })

  /**
   * 正文宽度变了：整段重排，把阅读位置放回去。
   *
   * 跟底时贴新的底（宽度变了，旧的"底"已经不是底）；不跟底就按锚点还原，
   * 还原之后再重记一次 —— 下一次宽度变化以这里为准。
   */
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const previous = lastWidth.current
    lastWidth.current = widthKey
    if (previous === null || previous === widthKey) {
      capture()
      return
    }
    if (followRef.current) el.scrollTop = el.scrollHeight
    else apply()
    capture()
  }, [widthKey, apply, capture, followRef, scrollRef])

  // 晚到的图片 / 代码块会把高度撑开：还在补历史时就继续对齐。
  useEffect(() => {
    const column = scrollRef.current?.querySelector('.agent__column')
    if (!column || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      if (settleUntil.current > Date.now()) apply()
    })
    ro.observe(column)
    return () => ro.disconnect()
  }, [apply, scrollRef])

  // 滚动停下之后重记锚点（滚动中每帧都量一遍没必要）。
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onScroll = () => {
      if (captureTimer.current !== null) return
      captureTimer.current = window.setTimeout(() => {
        captureTimer.current = null
        // 还在补历史的钉子窗口里：别把"正在被对齐"的位置记成新的锚点。
        if (settleUntil.current > Date.now()) return
        capture()
      }, CAPTURE_DELAY)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      el.removeEventListener('scroll', onScroll)
      if (captureTimer.current !== null) window.clearTimeout(captureTimer.current)
    }
  }, [capture, scrollRef])

  /**
   * 指针按下就记一次：拖分隔条 / 拖正文把手都是"按下 → 改宽度"，
   * 宽度变之前锚点必须已经是最新的（等滚动去抖那 100ms 可能还没落）。
   * 用捕获阶段，保证早于任何拖动 handler。
   */
  useEffect(() => {
    const onDown = () => capture()
    document.addEventListener('pointerdown', onDown, { capture: true, passive: true })
    return () => document.removeEventListener('pointerdown', onDown, { capture: true })
  }, [capture])

  // 补历史还在钉的时候用户自己动手了：让位，别跟他抢滚动条。
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const yieldToUser = () => {
      if (settleUntil.current > 0) clear()
    }
    el.addEventListener('wheel', yieldToUser, { passive: true })
    el.addEventListener('touchstart', yieldToUser, { passive: true })
    el.addEventListener('pointerdown', yieldToUser)
    return () => {
      el.removeEventListener('wheel', yieldToUser)
      el.removeEventListener('touchstart', yieldToUser)
      el.removeEventListener('pointerdown', yieldToUser)
    }
  }, [clear, scrollRef])

  useEffect(
    () => () => {
      if (settleTimer.current !== null) window.clearTimeout(settleTimer.current)
      if (captureTimer.current !== null) window.clearTimeout(captureTimer.current)
    },
    [],
  )

  /** 对象本身要稳定：调用方会把它写进 effect 依赖（不稳会每次 render 触发一次复位）。 */
  return useMemo(() => ({ captureForSettle, clear }), [captureForSettle, clear])
}
