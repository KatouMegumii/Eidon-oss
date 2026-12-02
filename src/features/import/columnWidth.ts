import type { FieldProfile, SchemaField } from '../../lib/fileIngestApi'
import { displayCellValue, fmtRangeVal } from '../../lib/displayFormat'

/**
 * 列宽估算（2026-10-22 从 `DataVersionPreview` 抽出的**纯函数**）。
 *
 * 为什么值得单独一个文件：这四条决定了"打开一张表时每列多宽"，是最容易被抱怨、
 * 也最容易在改动里退化的地方（"名字被省略号截断了" / "右边空一大片"），
 * 而它们原来埋在 1,340 行的组件文件里、**一条测试都没有**。
 *
 * 口径（Data Wrangler）：
 * - 初始宽只保证**直方图 min/max 完整显示**；枚举值（Top 值）与内容缩略（省略号），不撑宽；
 * - 双击列头 / 双击把手 = max-content 展开，再双击收缩回内容宽。
 */
export const MIN_COL_WIDTH = 140
export const MAX_COL_WIDTH = 1200

/** 列宽把手不画"拖动中"样式：它的 hover/drag 表现由 `.preview-col-resize` 自己负责。 */
export const noopDragging = () => {}

/** 字符级宽度估算：中文 13px / ASCII 8px（12px 字体；数字按 8px 偏宽，覆盖 tabular-nums 等宽）。 */
export function textLen(text: string): number {
  let w = 0
  for (const ch of text) w += ch.charCodeAt(0) > 255 ? 13 : 8
  return w
}

/** 初始列宽（Data Wrangler 行为）：只保证直方图 min/max 完整显示；
 *  枚举值（Top 值）与数据内容缩略（省略号），不撑宽。 */
/** 10px 小字估算（直方图 min/max 行实际字体：中文 10px / ASCII 6px）。 */
export function textLenSmall(text: string): number {
  let w = 0
  for (const ch of text) w += ch.charCodeAt(0) > 255 ? 10 : 6
  return w
}

export function estimateColumnWidth(name: string, profileField?: FieldProfile): number {
  let w = MIN_COL_WIDTH
  // 列头（图标 + 名称 + 状态icon[筛选/排序，最多2] + ⋯ + 内边距）：固定开销 ~112px
  // （padding 8+6 + gap 6 + 图标 18 + 筛选/排序/⋯ 三按钮 54 + 空隙 + 名称右 padding 3），
  // 预留筛选/排序两个状态按钮的宽度，避免较长字段名（如 percent_col）被省略号截断。
  w = Math.max(w, textLen(name) + 112)
  if (profileField) {
    // 缺少/非重复 stats 行
    const stats = `${profileField.null_count.toLocaleString()} (${Math.round(profileField.null_ratio * 100)}%)`
    w = Math.max(w, textLen(stats) + 30)
    // 直方图 min/max 刻度：下方为并排两端（space-between）两 span——估算按
    // 「两文本实际 10px 宽之和 + gap 10 + padding 16」，既完整显示又中间空白紧凑。
    if (profileField.min || profileField.max) {
      const left = profileField.min ? `最小 ${fmtRangeVal(profileField.min)}` : ''
      const right = profileField.max ? `最大 ${fmtRangeVal(profileField.max)}` : ''
      const pairWidth = textLenSmall(left) + (left && right ? textLenSmall(right) : 0)
      w = Math.max(w, pairWidth + 26)
    }
  }
  return Math.min(MAX_COL_WIDTH, Math.ceil(w))
}

/** 双击扩展列宽（Data Wrangler max-content）：初始宽 + 枚举 Top 值 + 数据内容实际宽。
 *  双击后按内容展开；拖长后双击会收缩回内容宽。 */
export function computeExpandWidth(
  name: string,
  rows: Record<string, unknown>[],
  field: SchemaField,
  profileField?: FieldProfile,
): number {
  let w = estimateColumnWidth(name, profileField)
  if (profileField) {
    for (const t of profileField.top_values.slice(0, 3)) {
      w = Math.max(w, textLen(t.value) + 58) // 占比图行：label + pct
    }
  }
  for (const r of rows.slice(0, 20)) {
    const v = r[field.name]
    const t = v === null || v === undefined ? '—' : String(displayCellValue(v, field))
    w = Math.max(w, textLen(t) + 20)
  }
  return Math.min(MAX_COL_WIDTH, Math.ceil(w))
}
