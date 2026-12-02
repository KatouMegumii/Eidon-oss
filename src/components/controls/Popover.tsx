import type { ReactNode, RefObject } from 'react'
import { AnchoredLayer, type PopoverAlign, type PopoverSide } from './AnchoredLayer'
import styles from './Popover.module.css'

/**
 * 锚定浮层（Level 2）：用量明细、数据源下拉等都用它。
 * 内容自己排版，这里只给外壳；定位、点外面关闭与 Esc 在 `AnchoredLayer`（Base UI）。
 */
export function Popover({
  anchorRef,
  open,
  onClose,
  children,
  minWidth,
  maxWidth,
  maxHeight,
  className,
  align = 'start',
  side = 'below',
  sideAnchorRef,
  sideOffset,
  sideTopShift,
  ariaLabel,
  layerClassName,
  container,
}: {
  anchorRef: RefObject<HTMLElement | null>
  open: boolean
  onClose: () => void
  children: ReactNode
  minWidth?: number | string
  maxWidth?: number
  /** 再压一层高度上限（与可用空间取小）：下拉不需要那么长就用它缩短。 */
  maxHeight?: number
  className?: string
  /** `end` = 右对齐锚点（从点击处往左下展开）。 */
  align?: PopoverAlign
  /** 开在锚点哪一侧：默认 `below`；`right` = 贴在按钮右侧（画布左上角那枚方形按钮用）。 */
  side?: PopoverSide
  /** `side="right"` 时按哪个盒子定位（不传按锚点自己）；用来与"一组按钮的外框"上对齐。 */
  sideAnchorRef?: RefObject<HTMLElement | null>
  /** 与锚点之间的间距（默认 4px）。 */
  sideOffset?: number
  /** 右侧档的纵向微调（px，正数往下）。 */
  sideTopShift?: number
  /** 无障碍名字：给了就带上 `role="dialog"` + `aria-label`（浮层是一块对话框） */
  ariaLabel?: string
  /**
   * 层级类（挂在**定位层**上，不是面板上）。默认 `--z-modal`；需要"高于正文、低于菜单/模态"的
   * 浮层（对话底部的统计卡）传自己的层。
   */
  layerClassName?: string
  /**
   * 挂哪儿。默认 body；产品自己的浮层传 `'product'`（挂到锚点所在的 `[data-product]` 根），
   * 这样产品作用域的样式（`.dash .xxx`）与 CSS 变量照常命中。
   */
  container?: 'product' | RefObject<HTMLElement | null> | HTMLElement
}) {
  return (
    <AnchoredLayer
      anchorRef={anchorRef}
      open={open}
      onClose={onClose}
      className={`${styles.pop}${className ? ` ${className}` : ''}`}
      // 至少和锚点一样宽（右侧档贴着按钮长出来，不跟按钮比宽）
      minWidth={minWidth ?? (side === 'right' ? undefined : 'max(var(--anchor-width), 220px)')}
      maxWidth={maxWidth}
      maxHeight={maxHeight}
      align={align}
      side={side}
      sideAnchorRef={sideAnchorRef}
      sideOffset={sideOffset}
      sideTopShift={sideTopShift}
      role={ariaLabel ? 'dialog' : undefined}
      ariaLabel={ariaLabel}
      layerClassName={layerClassName}
      container={container}
    >
      {children}
    </AnchoredLayer>
  )
}
