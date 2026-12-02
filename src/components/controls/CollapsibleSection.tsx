import { ChevronDown, ChevronRight } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { prefersReducedMotion } from '../../lib/anim'
import styles from './CollapsibleSection.module.css'

/**
 * CollapsibleSection — 折叠区原语（**全仓唯一一份**）。
 *
 * 出处：数据集预览右栏「数据洞察」里的 `DwBlock`（`components/import/DwDetailPanel.tsx`）。
 * 抽成共用件之后**两处都用它**：
 *   - 数据洞察：数据摘要 / 筛选器 / 排序（`layout.css` 的 `.dw-blk*` 管块高与滚动）
 *   - 画布右栏 inspector：位置与尺寸 / 对齐参考（`dashboardBuilder.css` 的 `.group-*`）
 * 于是「chevron 开合手势 + aria-expanded + 收起动画 + 收起逻辑」只有一处实现 —— 别再写第二枚折叠控件。
 *
 * 展开状态**由调用方持有**（跟 DwDetailPanel 一样：面板组件里一个 `useState`），
 * 因为相邻块的高度再分配、以及"切换选中后保持折叠"都归调用方说了算。
 *
 * **动画**（用户 2026-10-13："模仿数据集预览里图3这个栏，做收起的动画吧，现在太直出了"）：
 * 收起/展开时量一次内容高，用 WAAPI 把 `max-height` 从 `内容高` ↔ `0` 推过去 ——
 * **200ms / ease-out**，跟数据洞察那三个块头 `.dw-blk` 的 `flex-basis` 过渡是同一对数值。
 * 内容**始终留在 DOM 里**（动画要它），收起时的静止态由 CSS 的 `max-height:0` 落位；
 * 动画期间临时打开 `overflow:hidden` 裁切，到位后放开（免得切掉 focus 环）。
 * 收起时给内容挂 `inert` —— `max-height:0` 的裁切不会把里面的控件移出 tab 序。
 * `prefers-reduced-motion` 时不动画，直接落位。
 * 高度由**布局**决定（不是 transform/scale）→ 底部锚定的那一组天然**向上长**，
 * 不需要 `transform-origin`。
 */
export interface CollapsibleSectionProps {
  /** 标题节点（自带样式类，如 `.group-title` / `.dw-blk-title`）。 */
  title: ReactNode
  open: boolean
  onToggle: () => void
  /** 根元素类名（`.property-section` / `.dw-blk`）。 */
  className?: string
  style?: CSSProperties
  /** 头部那一行的类名（行高 / 底色 / 内边距，如 `.dw-blk-head` / `.group-head`）。 */
  headClassName?: string
  /** 内容容器的类名（`.dw-blk-body` / `.group-body`）。 */
  bodyClassName?: string
  /** 头部右侧、**不在**开合按钮点击区里的内容（⋯ 菜单 / 下拉）。 */
  right?: ReactNode
  /** 开合 chevron 的附加类名（工作台传 `icon`，走设计稿那套描边规格）。 */
  chevronClassName?: string
  children: ReactNode
}

/** 与数据洞察 `.dw-blk` 的 `flex-basis 200ms ease-out` 对齐。 */
const COLLAPSE_MS = 200
const COLLAPSE_EASE = 'ease-out'

export function CollapsibleSection({
  title,
  open,
  onToggle,
  className,
  style,
  headClassName,
  bodyClassName,
  right,
  chevronClassName,
  children,
}: CollapsibleSectionProps) {
  const chevron = `collapse-chevron${chevronClassName ? ` ${chevronClassName}` : ''}`
  const bodyRef = useRef<HTMLDivElement | null>(null)
  // 上一帧的 `open`（`null` = 还没跑过）。**只有它真的变了才播动画** ——
  // 挂载、StrictMode 的二次执行、以及任何其它重渲染都直接落位。
  const prevOpen = useRef<boolean | null>(null)

  useLayoutEffect(() => {
    const el = bodyRef.current
    if (!el) return
    // 收起时里面的控件不该还能被 Tab 到（`max-height:0` 的裁切不会移出 tab 序）
    el.toggleAttribute('inert', !open)
    // 只有**用户真的开合**才播动画（2026-10-13 修）。原来用 `firstRender` ref 挡首次，
    // 但 StrictMode 会把 layout effect 跑两次：第二次 `firstRender` 已经是 `false`，
    // 于是挂载时照样播了一遍「满高 → 0」—— 用户看到的就是"重新选中时先展开、再收起"。
    const changed = prevOpen.current !== null && prevOpen.current !== open
    prevOpen.current = open
    if (!changed) return
    if (prefersReducedMotion() || typeof el.animate !== 'function') return
    const full = el.scrollHeight
    const from = open ? 0 : full
    const to = open ? full : 0
    // 动画期间才裁切（静止的展开态不裁，免得切掉按钮的 focus 环）
    el.style.overflow = 'hidden'
    const anim = el.animate([{ maxHeight: `${from}px` }, { maxHeight: `${to}px` }], {
      duration: COLLAPSE_MS,
      easing: COLLAPSE_EASE,
      fill: 'both',
    })
    const settle = () => {
      // 静止态交回 CSS（收起 = `[data-collapsed] > .collapse-body` 的 max-height:0）
      el.style.maxHeight = ''
      el.style.overflow = ''
    }
    anim.onfinish = settle
    anim.oncancel = settle
    return () => {
      anim.onfinish = null
      anim.oncancel = null
      anim.cancel()
      settle()
    }
  }, [open])

  return (
    <section
      className={`${styles.collapsible}${className ? ` ${className}` : ''}`}
      style={style}
      data-collapsed={!open}
    >
      <div className={`${styles.collapseHead}${headClassName ? ` ${headClassName}` : ''}`}>
        <button
          type="button"
          className={styles.collapseToggle}
          aria-expanded={open}
          onClick={onToggle}
        >
          {open ? (
            <ChevronDown className={chevron} size={12} />
          ) : (
            <ChevronRight className={chevron} size={12} />
          )}
          {title}
        </button>
        {right}
      </div>
      <div
        ref={bodyRef}
        className={`${styles.collapseBody}${bodyClassName ? ` ${bodyClassName}` : ''}`}
      >
        {children}
      </div>
    </section>
  )
}
