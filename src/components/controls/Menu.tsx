import {
  useMemo,
  type CSSProperties,
  type FocusEventHandler,
  type KeyboardEventHandler,
  type MouseEventHandler,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react'
import {
  AnchoredLayer,
  type LayerPoint,
  type PopoverAlign,
  type PopoverSide,
} from './AnchoredLayer'

/**
 * 菜单（Level 2）：点一下按钮弹出的一列操作 / 选项 —— 账户菜单、新建页面、预览表列头菜单与右键菜单、
 * 版本切换、输入卡的 `+` / 模型 / 项目 / 自主档位、数据洞察栏的 ⋯ 菜单（2026-11-04 收口）。
 *
 * 只管**开合、定位与 role**（底层 `AnchoredLayer`：portal 到 body、跟着锚点走、放不下翻面、
 * 点外面 / 右键 / Esc 关、关后焦点归还）。面板外观（底色 / 圆角 / 阴影 / 宽高上限）与行都归调用方的类，
 * 所以宽高默认**不压**：各菜单的 `max-height` / `min-width` 原样生效。
 *
 * 与 `Popover` 的分工：`Popover` 是一块内容（自带外壳、至少和锚点一样宽、`role="dialog"`）；
 * `Menu` 是一列项，外壳由调用方给。
 */
export function Menu({
  anchor,
  point,
  open,
  onClose,
  onEscape,
  initialFocus = false,
  children,
  className,
  style,
  popupRef,
  onKeyDown,
  onBlur,
  onClick,
  align = 'start',
  side = 'below',
  sideOffset = 4,
  role = 'menu',
  ariaLabel,
}: {
  /** 锚点：ref 或元素（同一个菜单有几个触发器时，传点下的那个元素） */
  anchor?: RefObject<HTMLElement | null> | HTMLElement | null
  /** 按视口里的一个点定位（右键菜单） */
  point?: LayerPoint
  open: boolean
  onClose: () => void
  /** Esc 先给调用方：返回 `true` = 已处理（退回上一层），这次不关 */
  onEscape?: () => boolean
  /** 打开时把焦点给谁（默认不动，留在触发器上；带搜索框的菜单给搜索框） */
  initialFocus?: false | RefObject<HTMLElement | null>
  children: ReactNode
  /** 面板的类（外观全在这里） */
  className: string
  style?: CSSProperties
  popupRef?: Ref<HTMLDivElement>
  /** 面板里的按键（必须挂这里，见 `AnchoredLayer` 同名参数） */
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>
  onBlur?: FocusEventHandler<HTMLDivElement>
  onClick?: MouseEventHandler<HTMLDivElement>
  align?: PopoverAlign
  side?: PopoverSide
  sideOffset?: number
  /** 默认 `menu`；版本切换这类单选列表传 `listbox`，带搜索框的面板传 `group` */
  role?: string
  ariaLabel?: string
}) {
  const anchorRef = useMemo(
    () => (anchor && 'current' in anchor ? anchor : { current: anchor ?? null }),
    [anchor],
  )
  return (
    <AnchoredLayer
      anchorRef={point ? undefined : anchorRef}
      point={point}
      open={open}
      onClose={onClose}
      onEscape={onEscape}
      initialFocus={initialFocus}
      className={className}
      style={style}
      popupRef={popupRef}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
      onClick={onClick}
      maxWidth={null}
      maxHeight={null}
      align={align}
      side={side}
      sideOffset={sideOffset}
      role={role}
      ariaLabel={ariaLabel}
    >
      {children}
    </AnchoredLayer>
  )
}
