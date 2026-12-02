import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type CSSProperties,
  type FocusEventHandler,
  type KeyboardEventHandler,
  type MouseEventHandler,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react'
import { Popover as Base } from '@base-ui/react/popover'
import styles from './AnchoredLayer.module.css'
import { productRootOf } from './productRoot'

/** 与锚点的对齐方式：`start` = 左对齐（往右下展开），`end` = 右对齐（往左下展开）。 */
export type PopoverAlign = 'start' | 'end'

/**
 * 浮层开在锚点的**哪一侧**：`below` = 下方（默认），`right` = 右侧，`above` = 上方。
 *
 * 右侧那档是给"左上角那枚方形按钮"用的（用户："点击添加数据集出现的那个下拉框，改成在右侧出现"）：
 * 从它正下方掉下来会盖住画布内容，贴右侧则像"从按钮里长出来"。
 */
export type PopoverSide = 'below' | 'right' | 'above'

const SIDE = { below: 'bottom', above: 'top', right: 'right' } as const

/** 浮层与容器边界的余量：留一点空间，视觉上不贴边。 */
const MARGIN = 8

/**
 * 浮层能用的边界：最近的对话框/弹窗，没有就是窗口。
 * 弹窗里的下拉不该跑出那个圆角矩形，否则看着像"飘到界面外面"。
 */
function boundaryOf(el: HTMLElement | null): { box: Element | null; width: number } {
  const box = el?.closest('[role="dialog"], .modal, .composite-import__content') ?? null
  const r = box?.getBoundingClientRect()
  if (box && r && r.width > 0 && r.height > 0) return { box, width: r.width }
  return { box: null, width: window.innerWidth }
}

/** 视口坐标里的一个点（右键菜单从点下的位置展开）。 */
export interface LayerPoint {
  x: number
  y: number
}

/**
 * 锚定浮层的底层（`Popover` / `Select` / 画布浮层共用；2026-11-03 起换成 Base UI）。
 *
 * - **定位**交给 Base UI 的 Positioner（Floating UI）：锚点滚到哪跟到哪，放不下就翻面、横向夹进边界；
 *   高度上限用它算好的 `--available-height`（宁可比内容矮、内部滚动，也不出界）。
 * - **关闭**只认两种：点外面（左键 click、右键）、Esc。点锚点本身、焦点移出不算（锚点自己的 onClick 负责开合）。
 *   浮层套浮层（`Popover` 里的 `Select`、工具栏下拉里的取色盘）由 Base UI 按 React 树判断，
 *   里层点一下不会关外层；里层 portal 出去的弹窗（取色盘的删除确认）只要是 Popup 的 React 子孙也算里面。
 * - **挂哪儿**：默认 body（外观全在原语自己的类里）；产品自己的浮层传 `container="product"`，
 *   挂到锚点所在的产品根（`[data-product]`），产品作用域的样式与变量照常命中 ——
 *   样式只认产品根，不认触发器在哪条祖先链上（工具栏 / 状态栏的层叠上下文也就关不住它）。
 *   不传时**显式**给 body —— 否则嵌在画布浮层里的 `Select` 会跟着上一层挂进产品根，吃到工作台的样式。
 * - 不抢焦点（`initialFocus` 默认不动，键盘留在触发器上）；关闭后焦点回到打开前的位置。
 */
export function AnchoredLayer({
  anchorRef,
  point,
  open,
  onClose,
  children,
  className,
  layerClassName,
  container,
  style,
  minWidth,
  maxWidth,
  maxHeight,
  align = 'start',
  side = 'below',
  sideAnchorRef,
  sideOffset = 4,
  sideTopShift = 0,
  collision = side === 'right' || point ? 'shift' : 'flip',
  boundary = 'dialog',
  initialFocus = false,
  onEscape,
  popupRef,
  onKeyDown,
  onBlur,
  onClick,
  role,
  ariaLabel,
}: {
  /** 锚点元素；给了 `point` 就按点定位（这时它只用来判断"点在锚点上不算点外面"） */
  anchorRef?: RefObject<HTMLElement | null>
  /** 按视口里的一个点定位（右键菜单） */
  point?: LayerPoint
  open: boolean
  onClose: () => void
  children: ReactNode
  className?: string
  /** 定位层（Positioner）的类：要改层级时用（默认 `--z-modal`） */
  layerClassName?: string
  /**
   * portal 到哪个元素里（不传 = body）：`product` = 锚点所在的产品根（打开那一刻量；不在产品里 = body。
   * 一挂载就开着的浮层量不到 —— 那时锚点的 ref 还没挂上）；按点定位的浮层没有锚点，直接传产品根。
   */
  container?: 'product' | RefObject<HTMLElement | null> | HTMLElement
  style?: CSSProperties
  /** 不传 = 由调用方的类决定 */
  minWidth?: number | string
  /** 不传 = 夹在边界内（上下档：边界宽减两条余量；右侧档：右边剩下的宽）；`null` = 不压，交给调用方的类 */
  maxWidth?: number | null
  /** 再压一层高度上限（与可用空间取小）；`null` = 不压（面板自己不滚动时用：压了会把内容截掉） */
  maxHeight?: number | null
  align?: PopoverAlign
  side?: PopoverSide
  /** `side="right"` 时按哪个盒子定位（不传按锚点自己）；用来与"一组按钮的外框"上对齐。 */
  sideAnchorRef?: RefObject<HTMLElement | null>
  sideOffset?: number
  /** 右侧档的纵向微调（px，正数往下）。 */
  sideTopShift?: number
  /**
   * 放不下时怎么办：`flip` = 翻到另一侧；`shift` = 不翻、整块挪进边界（可以压住锚点）。
   * 默认：右侧档与按点定位用 `shift`，其余 `flip`。
   */
  collision?: 'flip' | 'shift'
  /**
   * 边界：`dialog` = 锚点所在的对话框/弹窗（默认）；`viewport` = 窗口。
   * 取色盘用 `viewport`：它常开在工具栏下拉（也是 `role="dialog"`）里，比下拉本身还大，夹进去就压住了触发器。
   */
  boundary?: 'dialog' | 'viewport'
  /** 打开时把焦点给谁（默认不动） */
  initialFocus?: false | RefObject<HTMLElement | null>
  /** Esc 先给调用方：返回 `true` = 已经处理（比如从子列表退回上一层），这次不关 */
  onEscape?: () => boolean
  /** 拿到 Popup 元素（调用方要在面板里查 DOM 时用） */
  popupRef?: Ref<HTMLDivElement>
  /**
   * 面板里的按键（方向键选项等）。必须挂在这里、不能挂在触发器外面那层 div 上：
   * Base UI 的 portal 是两层嵌套的 React portal，面板里的事件对 portal **外面**的 React 祖先会派发两次。
   */
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>
  /** 面板里的失焦（同上，挂在面板上） */
  onBlur?: FocusEventHandler<HTMLDivElement>
  /** 面板里的点击（同上；预览表的列头菜单用它挡住表格"点空白取消选中"） */
  onClick?: MouseEventHandler<HTMLDivElement>
  role?: string
  ariaLabel?: string
}) {
  const px = point?.x
  const py = point?.y
  const byPoint = px != null
  // 边界与产品根在打开那一刻量（锚点所在的弹窗；按点定位 / `viewport` = 窗口），关上清掉，下次打开重量
  const [bounds, setBounds] = useState<
    (ReturnType<typeof boundaryOf> & { root: HTMLElement }) | null
  >(null)
  useLayoutEffect(() => {
    const viewport = byPoint || boundary === 'viewport'
    const anchor = anchorRef?.current ?? null
    setBounds(
      open ? { ...boundaryOf(viewport ? null : anchor), root: productRootOf(anchor) } : null,
    )
  }, [open, anchorRef, byPoint, boundary])

  // 点 = 一个 0×0 的虚拟锚（坐标变了才换对象，Floating UI 才会重算）
  const virtual = useMemo(() => {
    if (px == null || py == null) return null
    const rect = { x: px, y: py, left: px, top: py, right: px, bottom: py, width: 0, height: 0 }
    return { getBoundingClientRect: () => rect }
  }, [px, py])

  // 右键也算点外面（Base UI 的鼠标外点只认左键 click）：在画布上右键开菜单时，工具栏下拉得先收起，
  // 不然两层同时开着。右键点在任何一层浮层里、或锚点上不算
  useEffect(() => {
    if (!open) return
    const onContextMenu = (e: MouseEvent) => {
      const t = e.target
      if (!(t instanceof Element)) return
      if (t.closest(`.${styles.positioner}`) || anchorRef?.current?.contains(t)) return
      onClose()
    }
    document.addEventListener('contextmenu', onContextMenu, true)
    return () => document.removeEventListener('contextmenu', onContextMenu, true)
  }, [open, anchorRef, onClose])

  const available = 'max(160px, var(--available-height))'
  const layerStyle: CSSProperties = {
    minWidth,
    maxWidth:
      maxWidth === null
        ? undefined
        : (maxWidth ??
          (side === 'right'
            ? 'max(160px, var(--available-width))'
            : Math.max(160, (bounds?.width ?? 0) - MARGIN * 2))),
    maxHeight:
      maxHeight === null
        ? undefined
        : maxHeight == null
          ? available
          : `min(${available}, ${maxHeight}px)`,
    ...style,
  }

  return (
    <Base.Root
      open={open && bounds !== null}
      onOpenChange={(next, details) => {
        if (next) return
        const target = details.event.target
        const onAnchor = target instanceof Node && !!anchorRef?.current?.contains(target)
        if (details.reason === 'escape-key' && onEscape?.()) {
          details.cancel()
          return
        }
        if (details.reason === 'escape-key' || (details.reason === 'outside-press' && !onAnchor)) {
          onClose()
          return
        }
        // 其余的关闭（焦点移出、点在锚点上）一律作废：不取消的话 Base UI 会当成"已经关过一次"，
        // 把这次按下的记录清掉，紧跟着的那次 click 就不再算点外面（踩过：点完下拉里的一项，
        // 再点检查器的 tab，焦点先移出 → 下拉关不掉）
        details.cancel()
      }}
    >
      <Base.Portal
        container={
          container === 'product' ? (bounds?.root ?? document.body) : (container ?? document.body)
        }
      >
        <Base.Positioner
          className={layerClassName ? `${styles.positioner} ${layerClassName}` : styles.positioner}
          anchor={virtual ?? (side === 'right' && sideAnchorRef ? sideAnchorRef : anchorRef)}
          positionMethod="fixed"
          side={SIDE[side]}
          align={align}
          sideOffset={sideOffset}
          alignOffset={side === 'right' ? sideTopShift : 0}
          collisionPadding={MARGIN}
          collisionBoundary={bounds?.box ?? 'clipping-ancestors'}
          // shift：不许翻面（右侧档的顶边是拿来跟那组按钮上对齐的，翻了就歪；右键菜单要留在点下的位置），
          // 放不下只整块挪进边界
          collisionAvoidance={
            collision === 'shift'
              ? { side: 'shift', align: 'shift' }
              : { side: 'flip', align: 'shift', fallbackAxisSide: 'none' }
          }
        >
          <Base.Popup
            ref={popupRef}
            className={className ? `${className} ${styles.popup}` : styles.popup}
            style={layerStyle}
            initialFocus={initialFocus}
            onKeyDown={onKeyDown}
            onBlur={onBlur}
            onClick={onClick}
            role={role}
            aria-label={ariaLabel}
          >
            {children}
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  )
}
