import { useState, type RefObject } from 'react'
import { AnchoredLayer } from '../../components/controls/AnchoredLayer'
import { MenuSubmenu } from './MenuSubmenu'

/**
 * 画布右键菜单 —— 复用设计稿那套 `.dropdown` / `.menu-item` / `.menu-divider` / `.shortcut`
 * 的外观（样式表在 `dashboardBuilder.css` 的 `.dash` 作用域里）。
 *
 * 三条纪律：
 * ① **挂在 `.dash` 里**：面板走共享的 `AnchoredLayer`（Base UI），按右键点下的坐标定位、
 *    放不下就整块挪回视口；portal 到宿主给的 `container`（工作台顶层 `.dash-page`）——
 *    工作台样式表整份限定在 `.dash` 之下，portal 到 body 就没有样式了（`docs/ENGINEERING.md` §4.3）。
 * ② 子菜单**悬停向右展开**；右侧放不下就翻到左边、下方放不下就上移 —— 始终留在视口里。
 * ③ 关掉的路有：点别处 / Esc（`AnchoredLayer`）、画布滚动或缩放
 *    （由宿主在 `onViewportChange` 里调 `onClose`）、以及**执行完一项**。
 *
 * 面板的盒模型声明（`padding` / `min-width` / `display` / `gap`）写在**三个类**的选择器里
 * （`.dash .canvas-menu.context-menu`）—— 设计稿那条 `.dash .dropdown` 是 2 个类且写在后面，
 * 同权重时后写的赢（踩过这个坑）。层级在定位层上（`.dash .canvas-menu-layer`）。
 */
export type CanvasMenuEntry =
  | { kind: 'divider' }
  | {
      kind: 'item'
      id: string
      label: string
      /** 只做展示的快捷键标签（设计稿的规格；没接进快捷键注册表的照样显示） */
      shortcut?: string
      disabled?: boolean
      /** 子菜单（悬停 / 点击展开） */
      submenu?: CanvasMenuEntry[]
    }
  /** 一排色块（参考线「颜色」子菜单）：点一块就把这个值交回宿主（`onPick(id, value)`）。 */
  | {
      kind: 'swatches'
      id: string
      label: string
      colors: readonly { name: string; value: string }[]
      /** 当前值（带选中圈） */
      value?: string
    }

export interface CanvasContextMenuProps {
  /** 视口坐标（右键点下的位置） */
  x: number
  y: number
  /** 面板的无障碍名字（组件菜单 / 画布菜单） */
  label: string
  entries: CanvasMenuEntry[]
  /** `value` 只有色块那种条目会给（普通项只有一个 id） */
  onPick: (id: string, value?: string) => void
  onClose: () => void
  /** 挂到哪个元素里（工作台顶层 `.dash-page`；不在三栏里，免得被那一层的层叠关住） */
  container: RefObject<HTMLElement | null>
}

export function CanvasContextMenu({
  x,
  y,
  label,
  entries,
  onPick,
  onClose,
  container,
}: CanvasContextMenuProps) {
  return (
    <AnchoredLayer
      point={{ x, y }}
      container={container}
      layerClassName="canvas-menu-layer"
      open
      onClose={onClose}
      className="dropdown context-menu canvas-menu"
      sideOffset={0}
      maxWidth={null}
      maxHeight={null}
      role="menu"
      ariaLabel={label}
    >
      <MenuList entries={entries} onPick={onPick} />
    </AnchoredLayer>
  )
}

function MenuList({
  entries,
  onPick,
}: {
  entries: CanvasMenuEntry[]
  onPick: (id: string, value?: string) => void
}) {
  const [openId, setOpenId] = useState<string | null>(null)
  return (
    <>
      {entries.map((e, i) =>
        e.kind === 'divider' ? (
          <i key={`divider-${i}`} className="menu-divider" />
        ) : e.kind === 'swatches' ? (
          <SwatchRow key={e.id} entry={e} onPick={onPick} />
        ) : (
          <MenuRow
            key={e.id}
            entry={e}
            open={openId === e.id}
            onOpen={() => setOpenId(e.id)}
            onLeave={() => setOpenId((cur) => (cur === e.id ? null : cur))}
            onPick={onPick}
          />
        ),
      )}
    </>
  )
}

/** 一排色块（参考线「颜色」）：点一块 = 把这个颜色交回宿主并关掉菜单。 */
function SwatchRow({
  entry,
  onPick,
}: {
  entry: Extract<CanvasMenuEntry, { kind: 'swatches' }>
  onPick: (id: string, value?: string) => void
}) {
  return (
    <div className="guide-swatches" role="group" aria-label={entry.label}>
      {entry.colors.map((c) => {
        const on = c.value === entry.value
        return (
          <button
            key={c.value}
            type="button"
            className={`guide-swatch${on ? ' is-on' : ''}`}
            style={{ background: c.value }}
            aria-label={c.name}
            aria-pressed={on}
            onClick={() => onPick(entry.id, c.value)}
          />
        )
      })}
    </div>
  )
}

function MenuRow({
  entry,
  open,
  onOpen,
  onLeave,
  onPick,
}: {
  entry: Extract<CanvasMenuEntry, { kind: 'item' }>
  open: boolean
  onOpen: () => void
  onLeave: () => void
  onPick: (id: string, value?: string) => void
}) {
  const sub = entry.submenu
  const hasSub = !!sub && sub.length > 0
  return (
    // 悬停开子菜单：面板是这一行的**子节点**，所以指针移进子菜单不会触发 leave
    <div
      className="menu-row"
      onMouseEnter={hasSub ? onOpen : undefined}
      onMouseLeave={hasSub ? onLeave : undefined}
    >
      <button
        type="button"
        className="menu-item"
        role="menuitem"
        aria-label={entry.label}
        aria-haspopup={hasSub ? 'menu' : undefined}
        aria-expanded={hasSub ? open : undefined}
        disabled={entry.disabled}
        onClick={() => {
          // 有子菜单的项自己不干活：点它是开/关子菜单（键盘与触摸也能用）
          if (hasSub) {
            if (open) onLeave()
            else onOpen()
            return
          }
          onPick(entry.id)
        }}
      >
        <span>{entry.label}</span>
        {entry.shortcut && <span className="shortcut">{entry.shortcut}</span>}
        {hasSub && (
          <span className="submenu-arrow" aria-hidden="true">
            ›
          </span>
        )}
      </button>
      {hasSub && open && <SubMenu label={entry.label} entries={sub} onPick={onPick} />}
    </div>
  )
}

function SubMenu({
  label,
  entries,
  onPick,
}: {
  label: string
  entries: CanvasMenuEntry[]
  onPick: (id: string, value?: string) => void
}) {
  /* 框与落位（右翻左、上移）在 `MenuSubmenu` —— 与「新增组件」的两级菜单、「网格步长」的档位菜单同一份 */
  return (
    <MenuSubmenu label={label}>
      <MenuList entries={entries} onPick={onPick} />
    </MenuSubmenu>
  )
}
