import { newNodeId } from './nodes'

/**
 * 用户参考线（参考线 / 辅助线）—— 与「智能参考线」**不是一回事**。
 *
 * - **智能参考线**（`page.guides` 那个开关 + `PageCanvas` 里临时的 `.guide`）是拖动组件时
 *   自动闪一下的对齐提示，松手就没了；
 * - **用户参考线**（这里）是用户从右键菜单「添加垂直/水平参考线」放上去的辅助线，
 *   留在页面上、可拖动、可删。
 *
 * 三条口径：
 * ① 它是**画布坐标**（跟组件同一套像素），原点在画布左上角；画在 `.paper-host` 那一层，
 *    位置由 `PageCanvas` 折算成"画布在 host 里的偏移 + pos × 缩放"（线横跨整个编辑视图）；
 * ② 它**不进 `layout.nodes`** —— 不是组件，不参与选中 / 框选；
 * ③ 它是**页面内容**：存在页面设置里（`PageSettings.userGuides`，Rust 侧 `user_guides`，
 *    迁移 038 的一列 JSON），跟页面一起保存 / 撤销 / 共享 / 导出。
 *    2026-10-13 之前那版按 `pageId` 存 localStorage 的权宜做法**已删**（只剩这一条持久化路径）。
 * ④ 每条可以有自己的颜色（2026-10-13）：颜色是**可选**字段，老数据没有它就回默认色，
 *    长相不变；改颜色跟加 / 拖一样走页面数据的脏 + 撤销 + 保存那条路。
 */
export type GuideAxis = 'v' | 'h'

export interface UserGuide {
  id: string
  axis: GuideAxis
  /** 画布坐标：`v` 是 x，`h` 是 y */
  pos: number
  /**
   * 这条参考线自己的颜色（`#rgb` / `#rrggbb` / `#rrggbbaa`）。
   * **可选**：加颜色之前存的参考线没有这一格 → 用默认色（`DEFAULT_GUIDE_COLOR`，
   * 就是原来的强调蓝），老参考线长相不变。
   */
  color?: string
}

/**
 * 「颜色」子菜单里那排色板（用户 2026-10-13 给的截图：灰 / 橙 / 琥珀 / 黄绿 / … / 黑 / 白）。
 * 值直接当 CSS 颜色用（也是存进库的那个字符串）。
 */
export const GUIDE_COLORS: readonly { name: string; value: string }[] = [
  { name: '灰', value: '#94a3b8' },
  { name: '橙', value: '#f97316' },
  { name: '琥珀', value: '#f59e0b' },
  { name: '黄绿', value: '#84cc16' },
  { name: '绿', value: '#22c55e' },
  { name: '浅蓝', value: '#38bdf8' },
  { name: '蓝', value: '#3965e9' },
  { name: '紫', value: '#8b5cf6' },
  { name: '黑', value: '#1d2532' },
  { name: '白', value: '#ffffff' },
]

/** 没设颜色的参考线用的默认色（= 设计稿的强调蓝 `--blue`）。 */
export const DEFAULT_GUIDE_COLOR = '#3965e9'

/** 这条参考线实际用的颜色（没设 → 默认色）。 */
export function guideColor(g: UserGuide): string {
  return g.color ?? DEFAULT_GUIDE_COLOR
}

/**
 * 改一条参考线的颜色；找不到 / 颜色没变都返回 `null`
 * （别为一次空改动压快照 —— 与 `moveGuide` 同一条口径）。
 */
export function setGuideColor(guides: UserGuide[], id: string, color: string): UserGuide[] | null {
  const at = guides.findIndex((g) => g.id === id)
  if (at < 0) return null
  if (guideColor(guides[at]) === color) return null
  const out = [...guides]
  out[at] = { ...out[at], color }
  return out
}

/** 位置夹回画布内，并取整（与组件坐标同一套"整数像素"口径）。 */
export function clampGuidePos(pos: number, limit: number): number {
  if (!Number.isFinite(pos)) return 0
  return Math.min(Math.max(Math.round(pos), 0), Math.max(0, Math.round(limit)))
}

/**
 * 画布改小之后把参考线夹回页面内 —— 与组件的 `boundNodes` 同一条口径
 * （`lib/pageEditor/canvas.ts`）：**没动就原样返回同一个数组**（别为一次空改动压快照）。
 */
export function boundGuides(
  page: { width: number; height: number },
  guides: UserGuide[],
): UserGuide[] {
  let changed = false
  const out = guides.map((g) => {
    const pos = clampGuidePos(g.pos, g.axis === 'v' ? page.width : page.height)
    if (pos === g.pos) return g
    changed = true
    return { ...g, pos }
  })
  return changed ? out : guides
}

/** 加一条参考线（放在最后 —— 顺序不影响画法，只影响命中优先级）。 */
export function addGuide(
  guides: UserGuide[],
  axis: GuideAxis,
  pos: number,
  limit: number,
): UserGuide[] {
  return [...guides, { id: newNodeId(), axis, pos: clampGuidePos(pos, limit) }]
}

/** 拖动：位置没变返回 `null`（别为一次空改动压快照）。 */
export function moveGuide(
  guides: UserGuide[],
  id: string,
  pos: number,
  limit: number,
): UserGuide[] | null {
  const at = guides.findIndex((g) => g.id === id)
  if (at < 0) return null
  const next = clampGuidePos(pos, limit)
  if (next === guides[at].pos) return null
  const out = [...guides]
  out[at] = { ...out[at], pos: next }
  return out
}

/** 删掉某几条；没有可删的返回 `null`。 */
export function removeGuides(guides: UserGuide[], ids: string[]): UserGuide[] | null {
  const drop = new Set(ids)
  const out = guides.filter((g) => !drop.has(g.id))
  return out.length === guides.length ? null : out
}

/**
 * 拖动参考线时那个跟光标的标签：**相对页面中心**的位置（px）。
 * 0 = 正中间，往右/往下为正、往左/往上为负（用户 2026-10-13："居中显示0，往左往右+多少多少"）。
 */
export function guideOffset(pos: number, limit: number): number {
  return Math.round(pos - limit / 2)
}

/** 上面那个数的显示文本：正数带 `+`，0 与负数照常（少写文字：数字即位置，不写单位/说明）。 */
export function guideOffsetLabel(offset: number): string {
  return offset > 0 ? `+${offset}` : String(offset)
}
