/**
 * 对话右侧的**轮次轨道**（照 DSH 的 TurnNavigator，用户 2026-10-20）。
 *
 * 它只做一件事：让人一眼看见"这段对话有哪几轮、我现在读的哪一轮、点一下能去哪一轮"。
 * 视觉与节距原样照 DSH；唯一按用户要求改的是**当前刻度是蓝色长条**（DSH 是黑色）。
 *
 * 三条 DSH 的硬口径，别看漏：
 *   ① 刻度是**矢量**的 —— 横条恒 20×2，靠 `scaleX` 变长短（.6 / .9 / 1），不靠改宽度；
 *   ② 读数随滚动走（阅读线以上最后一个轮次），贴底时直接认最后一轮；
 *   ③ 轨道比可视区高时**自己在框里滚**，两端 24px 渐隐；指针在轨道上时不跟着挪，
 *      免得刻度从手底下跑掉。
 *
 * 它挂在滚动容器**外面**（`.agent` 里、`.agent__body` 旁），所以正文滚它不滚。
 */
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { ChatItem } from '../../lib/ai/transcript'
import {
  AT_BOTTOM_PX,
  FADE_PX,
  TURN_RAIL_MIN_WIDTH,
  activeTurnIndex,
  buildTurnMarks,
  markCenter,
  markTop,
  previewTopFor,
  railContentHeight,
  readingLineFor,
  type TurnMark,
} from '../../lib/ai/turnRail'
import { prefersReducedMotion } from '../../lib/anim'

/** 跳过去之后给顶栏留的呼吸（不然那一轮贴着视口上沿）。 */
const JUMP_TOP_INSET = 12

/**
 * 目标轮还没挂载时，最多等几帧。
 *
 * 扩窗要经过一次 React 提交；`requestAnimationFrame` 一般下一帧就能看见新节点，
 * 但慢设备/并发提交可能晚一两帧。给 8 帧（≈130ms）足够，且**有上限** ——
 * 永远找不到就放弃，不会留下一只永远在跑的 rAF。
 */
const JUMP_RETRY_FRAMES = 8

export interface TurnRailProps {
  items: readonly ChatItem[]
  /**
   * 正文窗口的起点下标（`AgentWindow` 的分页）。
   *
   * `mark.at >= loadedFrom` 才算挂进了正文；更早的刻度画成**短的**（DSH 的
   * `markUnloaded`：`scaleX(.4)` + 60% 不透明度），点它会先补页再跳。
   */
  loadedFrom: number
  /** 正文字滚动容器（`.agent__body`）。 */
  scrollRef: RefObject<HTMLElement | null>
  /** 还在生成 —— 最后一枚刻度会呼吸。 */
  streaming: boolean
  /** `.agent` 的实测宽度；0 = 还没量到（jsdom / 首帧），按"未知"处理。 */
  containerWidth: number
  /**
   * 会话标识（`sessionId`，新会话用 `'new'`）。
   *
   * 换会话时即使**轮数恰好相同**，锚点也全换了一批 —— 量法必须跟着重来，
   * 所以这里要一个显式的重开键，而不是只看轮数。
   */
  sessionKey: string
  /**
   * 跳转前先把目标轮次挂进 DOM（正文按需加载时，太老的轮次可能还没渲染）。
   * 给了就在第一次找不到锚点时调用一次，随后有限次重试。
   */
  onBeforeJump?: (itemId: string) => void
  /**
   * 现在读到第几轮（阅读线口径）。
   *
   * 窄栏里轨道自己不画，但**读数照样在跑** —— 窄栏那枚「会话导航」下拉要靠它标出当前行
   * （用户 2026-11-11："不知道目前 locate 在哪个"）。宽栏里这个回调没人用。
   */
  onActiveChange?: (index: number) => void
}

export const TurnRail = memo(function TurnRail({
  items,
  loadedFrom,
  scrollRef,
  streaming,
  containerWidth,
  sessionKey,
  onBeforeJump,
  onActiveChange,
}: TurnRailProps) {
  const marks = useMemo(() => buildTurnMarks(items, streaming), [items, streaming])
  /** 量锚点的回调要稳定（别让每个流式 token 都把整排锚点重量一遍）。 */
  const marksRef = useRef(marks)
  marksRef.current = marks
  const [activeIndex, setActiveIndex] = useState(0)
  /**
   * 预览：哪一轮 + 卡片相对轨道框的 `top`。
   *
   * `top` 是**实测**出来的（刻度元素相对框的位置），不是按「节距 × 序号」推的 ——
   * 而且夹的是**窗口**，不是框高（框是内容撑开的，短会话时比卡片还矮）。
   */
  const [preview, setPreview] = useState<{
    index: number
    /** 刻度中心（轨道框坐标）—— 二次校正时按真实卡高重新居中。 */
    center: number
    top: number
  } | null>(null)
  const previewIndex = preview?.index ?? null
  const [railScroll, setRailScroll] = useState(0)
  const [frameHeight, setFrameHeight] = useState(0)
  const previewId = useId()
  // 换到更短的会话时，state 可能还停在旧的轮次号上：按当前梯子夹一下。
  const safeActive = Math.min(activeIndex, Math.max(0, marks.length - 1))

  const navRef = useRef<HTMLElement>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const scrollerRef = useRef<HTMLDivElement>(null)
  /** 指针在轨道上时，自动跟随不许把刻度挪到手下（DSH 同一口径）。 */
  const pointerInside = useRef(false)
  /** 各轮锚点的**内容坐标**顶边；`null` = 这一轮还没挂进正文。 */
  const topsRef = useRef<(number | null)[]>([])
  /** 点刻度跳转期间钉住目标轮，别让滚动经过的每一轮都闪一下读数（DSH 同）。 */
  const pendingJump = useRef<number | null>(null)
  const pendingTimer = useRef<number | null>(null)
  /** 目标轮还没挂载时的重试帧（有上限，见 JUMP_RETRY_FRAMES）。 */
  const retryFrame = useRef<number | null>(null)

  /**
   * 重新量锚点（只在内容重排时做：换会话、图片载入、工具卡展开）。
   *
   * 锚点位置用 `getBoundingClientRect` 换算成内容坐标（不随滚动变），
   * 所以滚动时只需要比数字 —— 见 `updateActive`。
   */
  const measureTops = useCallback(() => {
    const container = scrollRef.current
    const current = marksRef.current
    if (!container || current.length === 0) return

    const anchors = new Map<string, HTMLElement>()
    container.querySelectorAll<HTMLElement>('[data-turn-anchor]').forEach((el) => {
      const id = el.dataset.turnAnchor
      if (id) anchors.set(id, el)
    })
    const containerTop = container.getBoundingClientRect().top
    const scrollTop = container.scrollTop
    topsRef.current = current.map((mark) => {
      const el = anchors.get(mark.id)
      return el ? el.getBoundingClientRect().top - containerTop + scrollTop : null
    })
  }, [scrollRef])

  /**
   * 决定"现在读到哪一轮"：贴底直接认最后一轮，否则取阅读线以上最后一个。
   * 可视高度为 0（jsdom / 隐藏）时不动读数 —— 量不到就别瞎猜。
   */
  const updateActive = useCallback(() => {
    const container = scrollRef.current
    const current = marksRef.current
    if (!container || current.length === 0) return
    if (pendingJump.current !== null) return
    const height = container.clientHeight
    if (height <= 0) return
    const scrollTop = container.scrollTop
    const atBottom = scrollTop + height >= container.scrollHeight - AT_BOTTOM_PX
    const line = scrollTop + readingLineFor(height)
    const next = atBottom ? current.length - 1 : activeTurnIndex(topsRef.current, line)
    if (next >= 0) setActiveIndex((prev) => (prev === next ? prev : next))
  }, [scrollRef])

  const measure = useCallback(() => {
    measureTops()
    updateActive()
  }, [measureTops, updateActive])

  /** 用户自己动手了：跳转的钉住状态立刻让位给真实读数。 */
  const releaseJump = useCallback(() => {
    pendingJump.current = null
    if (pendingTimer.current !== null) {
      window.clearTimeout(pendingTimer.current)
      pendingTimer.current = null
    }
  }, [])

  // 会话、轮数或"已挂载窗口"变了才重量（流式 token 不在其列）；再等一拍 ——
  // 发送后正文会贴底，那一拍之后"贴底"才算数。
  useEffect(() => {
    measure()
    const timer = window.setTimeout(measure, 0)
    return () => window.clearTimeout(timer)
  }, [measure, sessionKey, marks.length, loadedFrom])

  // 正文滚动：按帧只比数字（重量是内容重排时的事，不在滚动里做）。
  useEffect(() => {
    const container = scrollRef.current
    if (!container) return
    let frame: number | null = null
    const onScroll = () => {
      if (frame !== null) return
      frame = window.requestAnimationFrame(() => {
        frame = null
        updateActive()
      })
    }
    container.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      container.removeEventListener('scroll', onScroll)
      if (frame !== null) window.cancelAnimationFrame(frame)
    }
  }, [updateActive, scrollRef])

  // 用户自己滚 / 按下正文：跳转的"钉住"立刻让位给真实读数。
  useEffect(() => {
    const container = scrollRef.current
    if (!container) return
    container.addEventListener('wheel', releaseJump, { passive: true })
    container.addEventListener('touchstart', releaseJump, { passive: true })
    container.addEventListener('pointerdown', releaseJump)
    return () => {
      container.removeEventListener('wheel', releaseJump)
      container.removeEventListener('touchstart', releaseJump)
      container.removeEventListener('pointerdown', releaseJump)
    }
  }, [releaseJump, scrollRef])

  useEffect(
    () => () => {
      if (pendingTimer.current !== null) window.clearTimeout(pendingTimer.current)
      if (retryFrame.current !== null) window.cancelAnimationFrame(retryFrame.current)
    },
    [],
  )

  // 内容重排（图片载入、工具卡展开）也要重量：偏移只在布局变化时才会变。
  useEffect(() => {
    const column = scrollRef.current?.querySelector('.agent__column')
    if (!column || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => measure())
    ro.observe(column)
    return () => ro.disconnect()
  }, [measure, scrollRef])

  useEffect(() => {
    const onResize = () => measure()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [measure])

  // 轨道框自己的高度：判断要不要滚 / 两端渐隐。
  useEffect(() => {
    const el = navRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setFrameHeight(el.clientHeight))
    ro.observe(el)
    setFrameHeight(el.clientHeight)
    return () => ro.disconnect()
  }, [marks.length, containerWidth])

  // 轨道自己的滚动只影响"两端要不要渐隐"。
  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    const onScroll = () => setRailScroll(el.scrollTop)
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [marks.length, containerWidth])

  /**
   * 自动跟随：当前刻度落在渐隐带里时把它居中；落在不带里就**不动**。
   * 指针在轨道上时一律不动（DSH：刻度不许从手底下跑掉）。
   */
  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller || safeActive < 0 || pointerInside.current) return
    const height = scroller.clientHeight
    if (height <= 0) return
    const center = markCenter(safeActive)
    const current = scroller.scrollTop
    if (center >= current + FADE_PX && center <= current + height - FADE_PX) return
    const total = railContentHeight(marks.length)
    const target = Math.max(0, Math.min(total - height, center - height / 2))
    scroller.scrollTop = target
    setRailScroll(target)
  }, [safeActive, marks.length])

  const jumpTo = useCallback(
    (mark: TurnMark, index: number) => {
      const container = scrollRef.current
      if (!container) return
      const apply = () => {
        const target = container.querySelector<HTMLElement>(`[data-turn-anchor="${mark.id}"]`)
        if (!target) return false
        const top =
          target.getBoundingClientRect().top -
          container.getBoundingClientRect().top +
          container.scrollTop -
          JUMP_TOP_INSET
        const next = Math.max(0, top)
        if (typeof container.scrollTo === 'function') {
          container.scrollTo({
            top: next,
            behavior: prefersReducedMotion() ? 'auto' : 'smooth',
          })
        } else {
          container.scrollTop = next
        }
        // 平滑滚动会路过中间那些轮次：期间钉住目标，等落地再交还给真实读数。
        pendingJump.current = index
        setActiveIndex(index)
        if (pendingTimer.current !== null) window.clearTimeout(pendingTimer.current)
        pendingTimer.current = window.setTimeout(() => {
          pendingTimer.current = null
          pendingJump.current = null
          updateActive()
        }, 700)
        return true
      }
      if (apply()) return
      // 目标还没挂进 DOM（正文按需加载）：先让调用方把它挂上，然后**有限次**重试。
      // 一次 rAF 不一定够 —— 扩窗要走一次 React 提交，慢了就落空（DSH 的 loadThrough
      // 也是等页面装进窗口之后才跳）。重试有上限，绝不空转。
      onBeforeJump?.(mark.id)
      if (retryFrame.current !== null) window.cancelAnimationFrame(retryFrame.current)
      let tries = 0
      const retry = () => {
        retryFrame.current = null
        if (apply()) return
        tries += 1
        if (tries >= JUMP_RETRY_FRAMES) return
        retryFrame.current = window.requestAnimationFrame(retry)
      }
      retryFrame.current = window.requestAnimationFrame(retry)
    },
    [onBeforeJump, scrollRef, updateActive],
  )

  // 读数交给外面（窄栏那枚「会话导航」下拉据此标出当前行）。窄栏里轨道不画，
  // 但这几条 effect 照跑，所以"读到第几轮"在窄栏一样是准的。
  useEffect(() => {
    onActiveChange?.(safeActive)
  }, [onActiveChange, safeActive])

  if (marks.length < 2) return null
  if (containerWidth > 0 && containerWidth <= TURN_RAIL_MIN_WIDTH) return null

  const totalHeight = railContentHeight(marks.length)
  const scrollable = totalHeight > frameHeight + 1
  const fadeTop = scrollable && railScroll > 1
  const fadeBottom = scrollable && railScroll < totalHeight - frameHeight - 1

  const previewMark = previewIndex === null ? null : (marks[previewIndex] ?? null)

  /**
   * 显示某一轮的预览。
   *
   * 位置**用算的**（`中心 − 轨道滚动`），不读刻度盒子 —— 快速划过时每个 pointermove
   * 都 `getBoundingClientRect()` 会强制布局，卡片就追不上鼠标（用户 2026-10-21）。
   *
   * 纵向夹在**轨道框**里（DSH 的 `clamp(0, center − 50, 100% − 100)`）：所以贴到
   * 底部那几枚刻度时卡片不再下移、也永远不会越过最低那根条子（用户 2026-10-21）。
   */
  const showPreview = (index: number) => {
    const nav = navRef.current
    if (!nav) return
    const center = markCenter(index) - railScroll
    const frame = frameHeight || nav.clientHeight
    const top = previewTopFor(center, frame)
    setPreview((prev) =>
      prev !== null && prev.index === index && Math.abs(prev.top - top) < 0.5
        ? prev
        : { index, center, top },
    )
  }

  return (
    <nav
      ref={navRef}
      className="ai-turn-rail"
      aria-label="轮次导航"
      onPointerEnter={() => {
        pointerInside.current = true
      }}
      onPointerLeave={() => {
        pointerInside.current = false
        setPreview(null)
      }}
    >
      <div
        ref={scrollerRef}
        className={[
          'ai-turn-rail__scroller',
          fadeTop ? 'ai-turn-rail__scroller--fade-top' : '',
          fadeBottom ? 'ai-turn-rail__scroller--fade-bottom' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <div className="ai-turn-rail__marks" style={{ height: totalHeight }}>
          {marks.map((mark, index) => {
            // 还没挂进正文的轮次：刻度短一截、淡一点（DSH 的 markUnloaded），
            // 点它会"先补页再跳"，所以提示语也不一样。
            const unloaded = mark.at < loadedFrom
            // 未加载的刻度不可能"当前在读"：测量落地前 `safeActive` 可能还是 0，
            // 不能让一枚短刻度被画成长条。
            const active = index === safeActive && !unloaded
            const previewing = index === previewIndex
            return (
              <button
                key={mark.id}
                type="button"
                data-index={index}
                data-unloaded={unloaded ? '' : undefined}
                className={[
                  'ai-turn-rail__mark',
                  unloaded ? 'ai-turn-rail__mark--unloaded' : '',
                  active ? 'ai-turn-rail__mark--active' : '',
                  !active && previewing ? 'ai-turn-rail__mark--preview' : '',
                  mark.busy ? 'ai-turn-rail__mark--busy' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={{ top: markTop(index) }}
                aria-label={unloaded ? `加载并跳到第 ${mark.turn} 轮` : `跳到第 ${mark.turn} 轮`}
                aria-current={active ? 'true' : undefined}
                aria-busy={mark.busy ? 'true' : undefined}
                aria-describedby={previewing ? previewId : undefined}
                onPointerMove={() => showPreview(index)}
                onFocus={() => showPreview(index)}
                onBlur={() => setPreview(null)}
                onClick={() => jumpTo(mark, index)}
              />
            )
          })}
        </div>
      </div>

      {previewMark && preview && (
        <div
          ref={previewRef}
          id={previewId}
          role="tooltip"
          className="ai-turn-rail__preview"
          style={{ top: `${preview.top}px` }}
        >
          <div className="ai-turn-rail__prompt">
            {previewMark.prompt || `第 ${previewMark.turn} 轮`}
          </div>
          {previewMark.response !== '' && (
            <div className="ai-turn-rail__response">{previewMark.response}</div>
          )}
        </div>
      )}
    </nav>
  )
})
