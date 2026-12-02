import type { PageNode } from '../pageLayoutApi'

/**
 * 图层面板（左栏「图层」tab）的顺序口径 —— **画布是"数组靠后画在上面"**。
 *
 * 两条独立证据，不是猜的：
 * ① `PageCanvas` 按 `layout.nodes` 的顺序渲染 `.node`，而 `.node` 是 `position:absolute`
 *    且没有 `z-index` —— 同层级下 DOM 靠后的就画在上面，所以**数组最后一项 = 最前面**；
 * ② 后端 `canvas_nodes.ord` 就是**数组下标**（`repo/page_layout.rs`：`for (ord, n) in
 *    nodes.iter().enumerate()`），读回来 `ORDER BY ord ASC`，注释写着"ord 越大越上"。
 *
 * 面板显示的是**它的反序**（第一行 = 最前面），跟原来那句"从上到下，对应从前到后的层级"
 * 是同一个口径。所以：
 * - 「上移」= 往更前 = 在**数组里更靠后**；
 * - 「下移」= 往更后 = 在**数组里更靠前**。
 *
 * 这里的函数都只碰顺序、返回**新数组**（不改入参）；"什么都没变"一律返回 `null`，
 * 让调用方别为一次空改动压快照（撤销栈里不该出现"没变化的一步"）。
 */
/* 插入位的几何口径收在 `lib/listReorder`（侧栏的项目列表也用它），这里原样转出。 */
export { dropIndexAt } from '../listReorder'

/**
 * 右键菜单的「置于顶层 / 置于底层 / 前移一层 / 后移一层」。
 *
 * 与上面那组的分工：上面是**图层面板**（面板序 = 反序，一次动一行），这里是**画布右键菜单**
 * （直接吃**存储序**，可以一次动整个多选集）。两者改的是同一份顺序，口径也一样：
 * 数组靠后 = 画在上面。
 *
 * 四条都是纯函数、返回新数组；"什么都没变"一律返回 `null` —— 调用方不为空改动压撤销快照。
 * 整组移动时**保持组内相对顺序**（Figma 同款：多选置顶不会把组内顺序翻过来）。
 */
function sameOrder(a: PageNode[], b: PageNode[]): boolean {
  return a.length === b.length && a.every((n, i) => n.id === b[i].id)
}

/** 置于顶层：整组挪到数组末尾（画在最上面）。 */
export function bringToFront(nodes: PageNode[], ids: string[]): PageNode[] | null {
  const picked = new Set(ids)
  const moving = nodes.filter((n) => picked.has(n.id))
  if (moving.length === 0) return null
  const next = [...nodes.filter((n) => !picked.has(n.id)), ...moving]
  return sameOrder(nodes, next) ? null : next
}

/** 置于底层：整组挪到数组开头（画在最下面）。 */
export function sendToBack(nodes: PageNode[], ids: string[]): PageNode[] | null {
  const picked = new Set(ids)
  const moving = nodes.filter((n) => picked.has(n.id))
  if (moving.length === 0) return null
  const next = [...moving, ...nodes.filter((n) => !picked.has(n.id))]
  return sameOrder(nodes, next) ? null : next
}

/**
 * 前移一层：整组与"它们上方最近的**未选中**邻居"交换。
 * 从最上面往下走 —— 反过来会把同一组里相邻的两个互相顶掉。
 */
export function bringForward(nodes: PageNode[], ids: string[]): PageNode[] | null {
  const picked = new Set(ids)
  const next = [...nodes]
  let changed = false
  for (let i = next.length - 2; i >= 0; i -= 1) {
    if (picked.has(next[i].id) && !picked.has(next[i + 1].id)) {
      ;[next[i], next[i + 1]] = [next[i + 1], next[i]]
      changed = true
    }
  }
  return changed ? next : null
}

/** 后移一层：整组与"它们下方最近的**未选中**邻居"交换。 */
export function sendBackward(nodes: PageNode[], ids: string[]): PageNode[] | null {
  const picked = new Set(ids)
  const next = [...nodes]
  let changed = false
  for (let i = 1; i < next.length; i += 1) {
    if (picked.has(next[i].id) && !picked.has(next[i - 1].id)) {
      ;[next[i], next[i - 1]] = [next[i - 1], next[i]]
      changed = true
    }
  }
  return changed ? next : null
}
