/**
 * 列表拖动排序的**纯函数**（唯一一份）。
 *
 * 两处用法：画布左栏的图层树（`products/canvas/DashLeftPanel`）与侧栏的项目列表
 * （`components/layout/ProjectSidebarList`）。几何口径与"只换顺序、返回新数组"的约定
 * 两边一致，所以放在 `lib` 里共用，而不是各写一遍。
 */

/** 一行在视口里的纵向范围（`getBoundingClientRect()` 的两个边）。 */
export interface RowRect {
  top: number
  bottom: number
}

/**
 * 拖动时：指针的 y（视口坐标）落在**第几个插入位**（0..n）。
 * 每一行取中线，指针在中线之上就插到它前面；比所有中线都靠下就是最后。
 */
export function dropIndexAt(rows: RowRect[], y: number): number {
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i]
    if (y < (r.top + r.bottom) / 2) return i
  }
  return rows.length
}

/**
 * 把 `id` 挪到同组的第 `slot` 个插入位，返回**新数组**（不改入参）。
 *
 * `groupOf` 给出的分组只限制"能插到哪儿"：拖动不改归属，置顶的项目只在置顶段里换位置，
 * 普通项目也只在自己那一段里换 —— 否则松手后会被"置顶优先"重新排回去，看起来像没反应。
 * `slot` 用的是**含被拖行**的渲染顺序（`0..组内行数`），所以移走自己之后要往前补一位。
 */
export function reorderWithinGroups(
  ids: readonly string[],
  id: string,
  slot: number,
  groupOf: (id: string) => number,
): string[] {
  const group = groupOf(id)
  const groupIds = ids.filter((x) => groupOf(x) === group)
  const from = groupIds.indexOf(id)
  if (from < 0) return [...ids]

  const rest = groupIds.filter((x) => x !== id)
  const at = slot > from ? slot - 1 : slot
  const insertAt = Math.max(0, Math.min(at, rest.length))
  if (insertAt === from) return [...ids]

  rest.splice(insertAt, 0, id)
  let next = 0
  return ids.map((x) => (groupOf(x) === group ? rest[next++]! : x))
}

/**
 * 按存下来的 id 顺序排：列到的按顺序在前，**没列到的**保持传入顺序接在后面。
 *
 * 只认 `id`，不认类型 —— 项目、会话共用。新出现的项（刚建的 / 别人加的）不会被旧顺序
 * 吃掉，也不会把用户排好的位置整体顶乱。
 */
export function applyStoredOrder<T extends { id: string }>(
  items: readonly T[],
  order: readonly string[],
): T[] {
  if (order.length === 0) return [...items]
  const byId = new Map(items.map((item) => [item.id, item]))
  const seen = new Set(order)
  const known: T[] = []
  for (const id of order) {
    const item = byId.get(id)
    if (item) known.push(item)
  }
  return [...known, ...items.filter((item) => !seen.has(item.id))]
}

/**
 * 把"一段可见行的新顺序"写回**完整序列**：可见项按新顺序占回原来的槽位，
 * 不可见项原地不动。
 *
 * 侧栏的会话列表会按归档筛选、还会折起"展开其余"—— 用户只拖得动看得见的那几行，
 * 但落库的必须是完整序列（归档项也要保住位置，否则取消归档就跳到别处）。
 */
export function reorderSubset(full: readonly string[], nextVisible: readonly string[]): string[] {
  const visible = new Set(nextVisible)
  let i = 0
  return full.map((id) => (visible.has(id) ? nextVisible[i++]! : id))
}
