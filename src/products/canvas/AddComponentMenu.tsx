import { useState } from 'react'
import type { ChartMark, DividerDir, NodeKind } from '../../lib/pageLayoutApi'
import { DbIcon } from './dbIcons'
import { MenuSubmenu } from './MenuSubmenu'

/**
 * 「新增组件」那个下拉的内容（用户 2026-11-10 改版）。
 *
 * 上一版是一层平铺的菜单：两个分组标题（基础组件 / 分析图表）+ 十枚条目全摊在一个面板里，
 * 面板一开就有 500 多像素高，而且"分组标题"那行小字跟下面的行不是一套字。现在改成两级：
 *
 * ```
 * 新增组件 ▾
 * ┌──────────────┐
 * │ 基础组件    › │──▶ ┌──────────────┐
 * │ 分析图表    › │     │ 文本          │
 * └──────────────┘     │ 图片          │
 *                      │ 纵向分隔线     │
 *                      │ 横向分隔线     │
 *                      │ 筛选器  待接入 │
 *                      └──────────────┘
 * ```
 *
 * - 一级只有**两行**，而且是**正常的菜单行**（14px 主文字色、`--sp-2/--sp-3`、hover 浅蓝），
 *   不再是小标题那一档 —— 用户 2026-11-10："字号、字体、颜色都变成正常的行样式，不再是标题了"。
 * - hover（或点击 / 回车）向右展开**二级菜单**，里面是该组的条目；框与落位走 `MenuSubmenu`。
 * - 没实现的条目照样画、但灰着 + 右侧「待接入」（仓库规则：未实现的不许看起来能点）。
 * - 选完一项只**收起这一层**（整个下拉留着，可以连着加几枚）。
 */
interface AddMenuGroup {
  title: string
  items: {
    id: string
    label: string
    icon: string
    kind?: NodeKind
    dir?: DividerDir
    /** 图表画法：建组件时写进 props.mark（之后右栏可换）。 */
    mark?: ChartMark
  }[]
}

/** 两组（用户 2026-10-13："第一组是基础组件；第二组是分析图表，就是现在的侧边栏的数据可视化，再加一个地图"）。 */
const ADD_GROUPS: AddMenuGroup[] = [
  {
    title: '基础组件',
    items: [
      { id: 'text', label: '文本', icon: 'type', kind: 'text' },
      { id: 'image', label: '图片', icon: 'image', kind: 'image' },
      {
        id: 'divider-v',
        label: '纵向分隔线',
        icon: 'separator-vertical',
        kind: 'divider',
        dir: 'v',
      },
      {
        id: 'divider-h',
        label: '横向分隔线',
        icon: 'separator-horizontal',
        kind: 'divider',
        dir: 'h',
      },
      { id: 'filter', label: '筛选器', icon: 'funnel' },
    ],
  },
  {
    title: '分析图表',
    items: [
      // 2026-11-18：五种画法接了同一个组件类型（`analysis`），`mark` 只是它的初值 ——
      // 建出来之后在右栏能随时换画法，通道不丢。指标卡 / 地图还没做，仍然灰着。
      { id: 'bar', label: '条形图', icon: 'chart-column', kind: 'analysis', mark: 'bar' },
      { id: 'line', label: '折线图', icon: 'chart-line', kind: 'analysis', mark: 'line' },
      { id: 'area', label: '面积图', icon: 'chart-area', kind: 'analysis', mark: 'area' },
      { id: 'pie', label: '饼图', icon: 'chart-pie', kind: 'analysis', mark: 'pie' },
      { id: 'table', label: '数据表', icon: 'sheet', kind: 'analysis', mark: 'table' },
      { id: 'kpi', label: '指标卡', icon: 'gauge' },
      { id: 'map', label: '地图', icon: 'earth' },
    ],
  },
]

export interface AddComponentMenuProps {
  onAdd: (kind: NodeKind, dir?: DividerDir, mark?: ChartMark) => void
}

export function AddComponentMenu({ onAdd }: AddComponentMenuProps) {
  return (
    <div className="add-menu">
      {ADD_GROUPS.map((group) => (
        <AddGroupRow key={group.title} group={group} onAdd={onAdd} />
      ))}
    </div>
  )
}

function AddGroupRow({
  group,
  onAdd,
}: {
  group: AddMenuGroup
  onAdd: (kind: NodeKind, dir?: DividerDir, mark?: ChartMark) => void
}) {
  const [open, setOpen] = useState(false)
  const pad = (e: React.KeyboardEvent) => {
    // 点 / 回车都是"开合"，Esc 只收这一层（外面那层面板由 `AnchoredLayer` 管）
    if (e.key === 'Escape') {
      e.stopPropagation()
      setOpen(false)
    }
  }
  return (
    <div
      className="menu-row"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        className="menu-item"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={group.title}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={pad}
      >
        <span>{group.title}</span>
        <span className="submenu-arrow" aria-hidden="true">
          ›
        </span>
      </button>
      {open && (
        <MenuSubmenu label={group.title} onKeyDown={pad}>
          {group.items.map((item) => (
            <button
              key={item.id}
              type="button"
              className="menu-item"
              aria-label={item.label}
              disabled={!item.kind}
              onClick={() => {
                if (!item.kind) return
                onAdd(item.kind, item.dir, item.mark)
                // 只收这一层：**整个下拉留着**，可以连着加几枚（与「网格与视图」那些下拉同一口径）
                setOpen(false)
              }}
            >
              <DbIcon name={item.icon} />
              <span>{item.label}</span>
              {!item.kind && <span className="shortcut">待接入</span>}
            </button>
          ))}
        </MenuSubmenu>
      )}
    </div>
  )
}
