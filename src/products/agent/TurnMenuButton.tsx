import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Menu } from '../../components/controls/Menu'
import { MenuRows, type MenuOption } from '../../components/controls/MenuRows'
import { centerScrollTop, useTurnNav } from '../../lib/ai/turnNav'

/**
 * 窄栏里的**轮次导航**（用户 2026-11-11）：正文窄到右侧轨道收起时，顶栏 action 区
 * 出现这一枚按钮 —— 点开是下拉（每轮的提问当标题），悬停某一行在**右侧**浮一张
 * 预览卡（提问一行 + 回复三行，与轨道那张卡同一份内容）。
 *
 * 两条行为口径（用户 2026-11-11）：
 *   ① **打开时把"当前读到的那一轮"摆到可见 9 行的正中间**；下方不够就贴底（最靠近中间的位置）；
 *   ② **滚动列表时不触发 hover** —— 滚的时候行从指针底下过，不能一边滚一边闪预览卡；
 *      滚完也先不点亮，等指针真正动一下再恢复。
 *
 * 三处共用这一份：整屏对话页的顶栏 action 区（`ConversationTopbar` 注入）、
 * 四栏里对话栏头（`app/ChatCanvasSplit`）。数据与跳转由对话那边经 `lib/ai/turnNav` 发布，
 * 所以按钮在**外壳**里也能拿到轮次 —— 产品不许被外壳 import（`productBoundary.test.ts`）。
 *
 * 轨道没收起（宽栏）或不足两轮时**不渲染**：宽栏的导航就是右侧那条轨道。
 */
const CARD_WIDTH = 280
const CARD_GAP = 8
/** 预览卡的纵向预算：与轨道那张卡同高（提示词一行 + 回复三行）。 */
const CARD_HEIGHT = 100

/** 用户给的图标：一列轮次 + 右侧短刻度（就是那条轨道的形状）。 */
function TurnNavIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M15 12 L3 12" />
      <path d="M15 19 L3 19" />
      <path d="M15 5 L3 5" />
      <path d="M21 12 L19 12" />
      <path d="M21 19 L19 19" />
      <path d="M21 5 L19 5" />
    </svg>
  )
}

/** 预览卡贴在哪：**优先行的右侧**，右边放不下才翻到左侧（纵向夹进视口）。 */
function previewPlacement(rect: DOMRect): { left: number; top: number } {
  const vw = window.innerWidth || 0
  const vh = window.innerHeight || 0
  const rightSide = rect.right + CARD_GAP
  const left =
    vw > 0 && rightSide + CARD_WIDTH > vw - CARD_GAP
      ? Math.max(CARD_GAP, rect.left - CARD_GAP - CARD_WIDTH)
      : rightSide
  const top = Math.max(
    CARD_GAP,
    Math.min(rect.top, (vh || CARD_HEIGHT + CARD_GAP * 2) - CARD_HEIGHT - CARD_GAP),
  )
  return { left: Math.round(left), top: Math.round(top) }
}

export function TurnMenuButton() {
  const { marks, collapsed, active, loadedFrom, jump } = useTurnNav()
  const [open, setOpen] = useState(false)
  /** 键盘/指针高亮的那一行（与"现在读到第几轮"是两件事）。 */
  const [highlighted, setHighlighted] = useState(-1)
  const [preview, setPreview] = useState<{ index: number; left: number; top: number } | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  /** 列表正在滚（滚轮 / 触控板 / 拖滚动条）：这段时间里指针经过不算 hover。 */
  const scrolling = useRef(false)
  const scrollTimer = useRef<number | null>(null)
  /** 居中只在"打开那一刻"做一次：之后用户自己滚到哪就停在哪。 */
  const activeRef = useRef(active)
  activeRef.current = active

  const available = collapsed && marks.length >= 2

  // 轨道重新出现（正文变宽）/ 轮次不足两轮：菜单与预览一起收掉，别飘在那儿。
  useEffect(() => {
    if (available) return
    setOpen(false)
    setHighlighted(-1)
    setPreview(null)
  }, [available])

  /** 现在读到的那一轮的 id：交给 `MenuRows` 的"生效项"（浅蓝底 + 蓝字 + 行尾勾）。 */
  const currentId = active >= 0 ? marks[active]?.id : undefined

  const options: MenuOption[] = useMemo(
    () =>
      marks.map((mark) => ({
        value: mark.id,
        label: mark.prompt || `第 ${mark.turn} 轮`,
        title: mark.prompt || `第 ${mark.turn} 轮`,
      })),
    [marks],
  )

  /**
   * 滚列表时**关掉 hover**：行是从指针底下滑过去的，不是悬停（用户 2026-11-11）。
   * 滚动条不在这儿管了 —— 它已经**常驻**（`.is-scrollbar-visible`，用户 2026-11-11
   * "不行你就改成常驻"），不再依赖"滚一下才显、1.2s 后淡出"那套事件。
   *
   * **两个入口都接**（与 `lib/scrollReveal` 同一条经验）：应用跑在 WebKit 里，只挂 `scroll`
   * 未必每次都到；`wheel` 会冒泡、用户"滚一下"必中，所以它在前面兜底。
   */
  const bump = useCallback(() => {
    scrolling.current = true
    setPreview(null)
    if (scrollTimer.current !== null) window.clearTimeout(scrollTimer.current)
    scrollTimer.current = window.setTimeout(() => {
      scrolling.current = false
    }, 140)
  }, [])

  /** 滚轮 / 滚动：只做"这段时间不算 hover"（滚动条本身已常驻，见 `.is-scrollbar-visible`）。 */
  const onListScroll = () => {
    bump()
  }

  /**
   * 打开时做两件事（列表要等 portal 挂出来，最多等 10 帧，不空转）：
   *
   * ① 把**当前轮摆到可见区的正中间**：`scrollTop = 行顶 − (可视高 − 行高) / 2`，再夹到
   *    `[0, 最大滚动]` —— 下方不够时自然落到"贴底"，也就是最靠近中间的位置（用户 2026-11-11）。
   *    只用 rect 差算偏移，不读 `offsetTop`（行的 offsetParent 是面板，不是列表）。
   * ② 给列表挂一份**原生** `scroll` 监听：React 的捕获在 portal 里未必每次都到，
   *    而"滚的时候显滚动条 / 不算 hover"这件事必须稳（用户 2026-11-11）。
   */
  useEffect(() => {
    if (!open) return
    let frame: number | null = null
    let tries = 0
    let list: HTMLElement | null = null

    const onNativeScroll = () => bump()

    const setup = (el: HTMLElement) => {
      list = el
      el.addEventListener('scroll', onNativeScroll, { passive: true })

      const index = activeRef.current
      const row = index >= 0 ? document.getElementById(`${listId}-opt-${index}`) : null
      const max = el.scrollHeight - el.clientHeight
      if (!row) {
        el.scrollTop = 0
        return
      }
      const box = el.getBoundingClientRect()
      const rect = row.getBoundingClientRect()
      el.scrollTop = centerScrollTop({
        // 行顶相对列表顶（含当前滚动量，抵消掉就是"内容坐标"）
        rowOffset: el.scrollTop + (rect.top - box.top),
        listHeight: el.clientHeight,
        rowHeight: rect.height,
        maxScroll: max,
      })
    }

    const find = () => {
      frame = null
      const el = document.getElementById(listId)
      if (!el) {
        tries += 1
        if (tries < 10) frame = window.requestAnimationFrame(find)
        return
      }
      setup(el)
    }

    find()
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame)
      if (scrollTimer.current !== null) window.clearTimeout(scrollTimer.current)
      if (list) list.removeEventListener('scroll', onNativeScroll)
      scrolling.current = false
    }
  }, [bump, open, listId])

  if (!available) return null

  const close = () => {
    setOpen(false)
    setHighlighted(-1)
    setPreview(null)
  }

  /** 悬停 / 键盘移到某一行：把预览卡摆到那一行的右侧。 */
  const showPreview = (index: number) => {
    const el = document.getElementById(`${listId}-opt-${index}`)
    if (!el) return
    setPreview({ index, ...previewPlacement(el.getBoundingClientRect()) })
  }

  const onHighlight = (index: number) => {
    // 正在滚：行是从指针底下"滑过去"的，不是真的悬停（用户 2026-11-11）。
    if (scrolling.current) return
    if (index < 0) {
      setPreview(null)
      return
    }
    if (index === highlighted) return
    setHighlighted(index)
    showPreview(index)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const count = marks.length
    if (count === 0) return
    const next =
      event.key === 'ArrowDown'
        ? (highlighted + 1 + count) % count
        : (highlighted - 1 + count) % count
    setHighlighted(next)
    showPreview(next)
    document.getElementById(`${listId}-opt-${next}`)?.focus()
  }

  const previewMark = preview === null ? null : (marks[preview.index] ?? null)

  return (
    <div className="ai-turn-menu__root" ref={rootRef}>
      <button
        type="button"
        className="topbar-icon-btn"
        data-tooltip="会话导航"
        aria-label="会话导航"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <TurnNavIcon />
      </button>

      <Menu
        anchor={rootRef}
        open={open}
        onClose={close}
        className="agent__picker-menu ai-turn-menu"
        role="menu"
        ariaLabel="会话导航"
        align="end"
        side="below"
        sideOffset={8}
        onKeyDown={onKeyDown}
      >
        <div
          className="ai-turn-menu__body"
          onWheelCapture={onListScroll}
          onScrollCapture={onListScroll}
          onPointerLeave={() => setPreview(null)}
        >
          <MenuRows
            id={listId}
            ariaLabel="会话导航"
            className="sel__list--menu ai-turn-menu__rows is-scrollbar-visible"
            options={options}
            itemRole="menuitem"
            currentIndex={active}
            rowClassName={(_option, index) =>
              (marks[index]?.at ?? 0) < loadedFrom ? 'ai-turn-menu__item--unloaded' : undefined
            }
            value={currentId}
            showCheck
            activeIndex={highlighted}
            tabIndex={0}
            onHighlight={onHighlight}
            onPick={(_option, index) => {
              const mark = marks[index]
              if (mark) jump?.(mark.id)
              close()
            }}
          />
        </div>
      </Menu>

      {/* 预览卡挂 body：它不属于菜单面板（不能跟着列表滚动 / 被面板宽度裁掉），
          也不会接指针 —— 悬停仍然落在菜单那一行上。 */}
      {previewMark &&
        preview &&
        createPortal(
          <div
            className="ai-turn-menu__preview"
            style={{ left: preview.left, top: preview.top }}
            role="tooltip"
          >
            <div className="ai-turn-menu__prompt">
              {previewMark.prompt || `第 ${previewMark.turn} 轮`}
            </div>
            {previewMark.response !== '' && (
              <div className="ai-turn-menu__response">{previewMark.response}</div>
            )}
          </div>,
          document.body,
        )}
    </div>
  )
}
