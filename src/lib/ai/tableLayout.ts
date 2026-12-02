/**
 * 表格宽度的取舍（照 DSH 的 `TableWrapper` + `.md-table-wide`）。
 *
 * DSH 的规则是"先看装不装得下"，不是"看有几列"：
 *   ① 自然宽度 ≤ 正文列宽 ⇒ 铺满（`tableFill`，`width:100%`）；
 *   ② 装不下 ⇒ 往**右侧留白**里伸（`.md-table-wide`，左缘不移动），还不够才在自己那层横向滚。
 *
 * 本仓之前用 `:has(th:nth-child(4))` 猜"列多就横向滚"，列少但单元格很长时
 * 会误判（铺满后每格都在折行），列多但每格很短时又会无谓地横向滚。
 * 这里改成**实测**：把"自然宽度、列宽、正文区内容宽"三样交给纯函数判断，
 * 组件只负责量、函数负责决定 —— 于是规则可以单独测。
 */

export interface TableLayoutInput {
  /** 表格按 `max-content` 排出来的宽度（px）。 */
  natural: number
  /** 正文列宽（`.agent__column` 的 clientWidth）。 */
  column: number
  /** 正文区去掉内边距后的内容宽（`<body 区>` 的 clientWidth − 左右 padding）。 */
  bodyInner: number
}

export interface TableLayout {
  /** `fill`：铺满正文列；`bleed`：伸进两侧留白，仍装不下就横向滚。 */
  mode: 'fill' | 'bleed'
  /** 右侧还能借多少 px（`bleed` 时为右侧留白，否则 0）。左缘永远保持与正文对齐。 */
  bleed: number
}

/** 亚像素容差：`getBoundingClientRect().width` 是小数，直接比大小会误判。 */
const EPSILON = 0.5

export function tableLayout({ natural, column, bodyInner }: TableLayoutInput): TableLayout {
  if (!Number.isFinite(natural) || !Number.isFinite(column) || column <= 0) {
    return { mode: 'fill', bleed: 0 }
  }
  if (natural <= column + EPSILON) return { mode: 'fill', bleed: 0 }
  // 能借的量 = 正文列右侧的留白（窗口窄 / 列本身很宽时可能为 0）。
  // 只借右侧：左缘一旦移动，表格就跟正文错开了。
  const spare = Math.max(0, Math.round((bodyInner - column) / 2))
  return { mode: 'bleed', bleed: spare }
}
