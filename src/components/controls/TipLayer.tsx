import { useMemo, type ReactNode } from 'react'
import { Tooltip as Base } from '@base-ui/react/tooltip'
import styles from './TipLayer.module.css'

/** 说明开在锚点的哪一侧（放不下时自动翻到另一侧）。 */
export type TipSide = 'top' | 'bottom'
/** 与锚点的对齐：`center` = 居中（默认），`start` = 左缘对齐。 */
export type TipAlign = 'start' | 'center'

/** 一个 0×0 的虚拟锚：按视口里的一个点定位。 */
type VirtualAnchor = { getBoundingClientRect: () => DOMRect }

/** 与窗口边缘的余量。 */
const MARGIN = 8

/**
 * 悬停说明的底层（2026-11-04 起换成 Base UI Tooltip）：`data-tooltip`（`Tooltip.tsx` 的 `TooltipLayer`）
 * 与跟着指针走的提示牌（直方图、轨迹时间线）共用。
 *
 * - **挂 body**：不再被父级的 `overflow` 裁掉、也不再被父级的层叠上下文压住（原来的 `::after`
 *   跟着按钮在哪一层，顶栏那三枚按钮的说明被工作台工具栏盖过一次，2026-10-10）。
 * - **开合由调用方决定**（受控、没有 Trigger）：Base UI 只管定位、放不下时翻面 / 横向挪进窗口。
 * - 外观在 `className` 上（`data-tooltip` 用 `.bubble`，提示牌用各自的类）；定位层不接鼠标。
 */
export function TipLayer({
  open,
  anchor,
  side = 'bottom',
  align = 'center',
  sideOffset = 0,
  className,
  children,
}: {
  open: boolean
  anchor: Element | VirtualAnchor | null
  side?: TipSide
  align?: TipAlign
  sideOffset?: number
  className?: string
  children: ReactNode
}) {
  return (
    <Base.Root open={open && anchor !== null}>
      <Base.Portal container={document.body}>
        <Base.Positioner
          className={styles.positioner}
          anchor={anchor}
          positionMethod="fixed"
          side={side}
          align={align}
          sideOffset={sideOffset}
          collisionPadding={MARGIN}
          collisionAvoidance={{ side: 'flip', align: 'shift', fallbackAxisSide: 'none' }}
        >
          <Base.Popup className={className} role="tooltip">
            {children}
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  )
}

/** 视口里的一个点。 */
export interface TipPoint {
  x: number
  y: number
}

/**
 * 钉在视口某个点上的提示牌（左上角 = 这个点；调用方自己加上离指针的偏移）。
 * 指针挪了就换一个点，`null` = 收起。
 */
export function PointTip({
  point,
  className,
  children,
}: {
  point: TipPoint | null
  className?: string
  children: ReactNode
}) {
  const x = point?.x
  const y = point?.y
  // 坐标变了才换对象，Floating UI 才会重算
  const anchor = useMemo<VirtualAnchor | null>(() => {
    if (x == null || y == null) return null
    const rect = { x, y, left: x, top: y, right: x, bottom: y, width: 0, height: 0 }
    return { getBoundingClientRect: () => rect as DOMRect }
  }, [x, y])
  return (
    <TipLayer open={anchor !== null} anchor={anchor} align="start" className={className}>
      {children}
    </TipLayer>
  )
}

/** `data-tooltip` 那一档（`Tooltip.tsx` 懒加载它：Base UI 不进首屏包）。 */
export default function TooltipBubble({
  open,
  anchor,
  text,
  side,
  align,
}: {
  open: boolean
  anchor: Element | null
  text: string
  side: TipSide
  align: TipAlign
}) {
  return (
    <TipLayer
      open={open}
      anchor={anchor}
      side={side}
      align={align}
      sideOffset={4}
      className={styles.bubble}
    >
      {text}
    </TipLayer>
  )
}
