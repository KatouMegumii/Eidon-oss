import type { NodeKind, PageNode } from '../pageLayoutApi'
import { defaultName, nodeLabel, newNodeId } from './nodes'

/**
 * 组合（Group）—— 画布上的层级与图层树，纯逻辑（不碰 DOM / store，好测、能进撤销栈）。
 *
 * ## 数据模型
 *
 * 组合**自己也是一枚节点**（`kind = 'group'`），成员靠 `node.group_id` 指上来。
 * 于是"层级"只多一列，`nodes` 数组仍是**图层顺序的唯一权威**（数组靠后 = 画在上面），
 * 画布与后端 `ord` 都不用改口径。
 *
 * 两条不变量（本文件的函数负责维持，`normalizeGroups` 收口）：
 * ① **同一组合的成员在数组里连续** —— 于是"整组移动"就是搬一段连续区间；
 * ② 组合的矩形 = 它**所有后代**的并集（组合自己画不出东西，框只是给选中/对齐用）。
 *
 * ## 与图层树的关系
 *
 * 图层树是这份数据的**投影**：顶层 = `group_id` 为空（或指向不存在的组）的节点，
 * 某个组的子层 = `group_id === 组.id` 的节点，顺序都跟着数组（面板显示时再反序）。
 */

/** 一个组合的**直接**子节点（数组顺序）。 */
export function childrenOf(nodes: PageNode[], id: string | null): PageNode[] {
  return nodes.filter((n) => (n.group_id ?? null) === id)
}

/** 组合的直接子层数量（图层树右侧那个数字）。非组合 = 0。 */
export function childCount(nodes: PageNode[], id: string): number {
  return nodes.reduce((acc, n) => (n.group_id === id ? acc + 1 : acc), 0)
}

/** `id` 的全部后代（不含自己），数组顺序。 */
export function descendantIds(nodes: PageNode[], id: string): string[] {
  const out: string[] = []
  const walk = (parent: string) => {
    for (const n of nodes) {
      if (n.group_id === parent) {
        out.push(n.id)
        walk(n.id)
      }
    }
  }
  walk(id)
  return out
}

/** `id` 自己 + 全部后代（"整组"要动的那一撮）。 */
export function subtreeIds(nodes: PageNode[], id: string): string[] {
  return [id, ...descendantIds(nodes, id)]
}

/** 顺着 `group_id` 往上找最外层的祖先（没有组合就是自己）。 */
export function outermostId(nodes: PageNode[], id: string): string {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  let cur = byId.get(id)
  const seen = new Set<string>()
  while (cur && cur.group_id && !seen.has(cur.id)) {
    seen.add(cur.id)
    const parent = byId.get(cur.group_id)
    if (!parent || parent.kind !== 'group') break
    cur = parent
  }
  return cur?.id ?? id
}

/** 从最外层到 `id` 自己这条祖先链（`[最外层, …, id]`）。 */
export function ancestorChain(nodes: PageNode[], id: string): string[] {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const chain: string[] = []
  let cur = byId.get(id)
  const seen = new Set<string>()
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id)
    chain.unshift(cur.id)
    const parent = cur.group_id ? byId.get(cur.group_id) : undefined
    cur = parent && parent.kind === 'group' ? parent : undefined
  }
  return chain
}

/**
 * 画布上点一枚时该选中谁 —— **复刻 PowerPoint 的钻取**（用户 2026-10-13：
 * "这个组合的逻辑如果你不理解我在说什么，你就复刻 ppt 的逻辑就好了"）：
 *
 * - 点组合里的成员 → 先选中**最外层那个组合**（这时整组一起动）；
 * - **再点一次**（它已经在选中集里）→ 往下钻一层，选到链上的下一级；
 * - 一直钻到最里面那枚组件为止；
 * - 点别的（或空白）→ 回到最外层。
 *
 * 于是"选中组合"与"选中次级/最小组件"是同一个手势的两拍，不用额外的修饰键。
 */
export function drillSelection(nodes: PageNode[], id: string, selection: string[]): string[] {
  const chain = ancestorChain(nodes, id)
  if (chain.length === 0) return [id]
  const cur = selection.length === 1 ? selection[0] : null
  const at = cur ? chain.indexOf(cur) : -1
  if (at >= 0 && at < chain.length - 1) return [chain[at + 1]]
  // 已经钻到最里面那一枚：再点不变（否则会在"组 ↔ 子层"之间来回跳）
  if (at === chain.length - 1) return [chain[at]]
  return [chain[0]]
}

/**
 * 选中集补成"**要一起动**的那一撮"：组合 → 它自己 + 全部后代。
 *
 * 拖动 / 缩放 / 对齐走的是这个（选中集里可能只有一枚组合，但真正要挪的是它下面那些），
 * 而**高亮**只认选中集本身 —— 所以"选中组合"时只有组合那一行亮
 * （用户 2026-10-13："选中组合就高亮组合就好了，不用把他下属的都选中"）。
 */
export function editSelection(nodes: PageNode[], ids: string[]): string[] {
  const out = new Set<string>()
  for (const id of ids) {
    out.add(id)
    for (const d of descendantIds(nodes, id)) out.add(d)
  }
  return [...out]
}

/** 画布上点 / 框到某一枚时，真正要进**选中集**的那一撮：**只选最外层那个组合**。 */
export function clickSelection(nodes: PageNode[], id: string): string[] {
  return [outermostId(nodes, id)]
}

/**
 * 选中集现在算"哪个组合"：所有成员都属于**同一个**最外层组合时返回它，否则 `null`。
 * 右键菜单的「取消组合」/「重新组合」用它判断该对谁下手。
 */
export function groupOfSelection(nodes: PageNode[], ids: string[]): string | null {
  if (ids.length === 0) return null
  const outer = ids.map((id) => outermostId(nodes, id))
  const first = outer[0]
  if (!outer.every((o) => o === first)) return null
  const node = nodes.find((n) => n.id === first)
  return node?.kind === 'group' ? first : null
}

/**
 * 把一份"选中集"补成"整组"：选到组里的任何一枚，整组一起动。
 * 组合之间的父子关系会被折叠（选了子组也等于选了父组）。
 */
export function expandSelection(nodes: PageNode[], ids: string[]): string[] {
  const out = new Set<string>()
  for (const id of ids) out.add(outermostId(nodes, id))
  return [...out]
}

/**
 * 组合矩形在成员并集外面留的这一圈（画布 px）。
 *
 * 用户 2026-10-13："组合的框，没给实际的组件留出一点边距，看起来观感不好" ——
 * 框贴着组件边缘会跟组件自己的选中框糊在一起，留 8px 才看得出"这是一个容器"。
 */
export const GROUP_PAD = 8

/** 组合的矩形 = 全部后代的并集 + 一圈 `GROUP_PAD`（没有后代就退回它自己的框）。 */
export function groupBox(
  nodes: PageNode[],
  id: string,
): { x: number; y: number; w: number; h: number } | null {
  const members = subtreeIds(nodes, id)
    .slice(1)
    .map((mid) => nodes.find((n) => n.id === mid))
    .filter((n): n is PageNode => !!n && n.kind !== 'group')
  if (members.length === 0) {
    const self = nodes.find((n) => n.id === id)
    return self ? { x: self.x, y: self.y, w: self.w, h: self.h } : null
  }
  const x = Math.min(...members.map((n) => n.x)) - GROUP_PAD
  const y = Math.min(...members.map((n) => n.y)) - GROUP_PAD
  const r = Math.max(...members.map((n) => n.x + n.w)) + GROUP_PAD
  const b = Math.max(...members.map((n) => n.y + n.h)) + GROUP_PAD
  return { x, y, w: r - x, h: b - y }
}

/**
 * 归一化：**连续性 + 组合矩形 + 悬挂引用**。每次编辑之后跑一遍（改了就返回新数组，
 * 没改就原样返回**同一个引用**，免得调用方为一次空改动压快照）。
 *
 * - 父指针指向不存在的节点 / 指向非组合 → 当成顶层；
 * - 每个组合的后代在数组里**连续**（组节点排在它自己那段的后一位，即"最上面"）；
 * - 组合的矩形重算成后代的并集。
 */
export function normalizeGroups(nodes: PageNode[]): PageNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const fixed = nodes.map((n) => {
    const parent = n.group_id ?? null
    if (!parent) return n
    const p = byId.get(parent)
    if (!p || p.kind !== 'group' || parent === n.id) return { ...n, group_id: null }
    return n
  })
  // 防环：顺着父指针往上走，走到重复就把它当顶层（正常路径上不会发生，归一化要兜住）。
  const safe = fixed.map((n) => {
    let cur = n
    const seen = new Set<string>([n.id])
    while (cur.group_id) {
      if (seen.has(cur.group_id)) return { ...n, group_id: null }
      seen.add(cur.group_id)
      const parent = byId.get(cur.group_id)
      if (!parent) break
      cur = parent
    }
    return n
  })

  // 空组合直接删掉：一枚没有任何后代的"组合"在图层树里只是噪音（用户删光成员、
  // 或早期版本把 `group_id` 存丢了，都会留下这种空壳）。
  const alive = new Set(safe.map((n) => n.id))
  const hasChild = new Set(safe.filter((n) => n.group_id).map((n) => n.group_id as string))
  const kept = safe.filter((n) => {
    if (n.kind !== 'group') return true
    if (!alive.has(n.id)) return false
    return hasChild.has(n.id)
  })

  // 重排：深度优先把每个组合的子层收成连续一段，组节点排在子层**之后**（数组靠后 = 更上，
  // 面板反序显示时组那一行就在子层**上面**）。
  const roots = kept.filter((n) => !n.group_id)
  const out: PageNode[] = []
  const emit = (n: PageNode) => {
    if (n.kind !== 'group') {
      out.push(n)
      return
    }
    const kids = kept.filter((k) => k.group_id === n.id)
    for (const k of kids) emit(k)
    out.push(n)
  }
  for (const r of roots) emit(r)
  // 兜底：万一有节点没被走到（父指针自洽性有问题），原样补在后面。
  for (const n of kept) if (!out.includes(n)) out.push(n)

  // 组合矩形
  const withBoxes = out.map((n) => {
    if (n.kind !== 'group') return n
    const box = groupBox(out, n.id)
    if (!box) return n
    if (n.x === box.x && n.y === box.y && n.w === box.w && n.h === box.h) return n
    return { ...n, ...box }
  })
  const same = withBoxes.length === nodes.length && withBoxes.every((n, i) => n === nodes[i])
  return same ? nodes : withBoxes
}

/** 找一组 id 里"最外层"的那些（祖先也在选中集里时，只留祖先）。 */
function topMost(nodes: PageNode[], ids: string[]): string[] {
  const picked = new Set(ids)
  return ids.filter((id) => {
    const outer = outermostId(nodes, id)
    return outer === id || !picked.has(outer)
  })
}

/**
 * 成组（⌥⌘G）：把选中的节点收进一个**新建的组合**，组合插在这撮节点原来的位置
 * （保持层级不跳），成员顺序不变。
 *
 * 选中集里若有"祖先 + 后代"，只按祖先算（后代的归属本来就是祖先）。
 * 少于两枚（或只剩一枚）时返回 `null`：一枚组件成组没有意义。
 */
export function groupNodes(nodes: PageNode[], ids: string[]): PageNode[] | null {
  const picked = new Set(expandSelection(nodes, ids))
  const members = nodes.filter((n) => picked.has(n.id))
  if (members.length < 2) return null
  const tops = topMost(
    nodes,
    members.map((n) => n.id),
  )
  const topSet = new Set(tops)
  const groupId = newNodeId()
  // 新组合的父 = **最外层成员**的父（不能取 members[0]：它可能是被选中的子层，
  // 那样新组合会挂到"马上要成为它子层"的节点上，直接成环）。
  const firstTop = nodes.find((n) => n.id === tops[0])
  const parent = firstTop?.group_id ?? null
  const group: PageNode = {
    id: groupId,
    kind: 'group' as NodeKind,
    props: {} as PageNode['props'],
    name: defaultName('group', nodes),
    x: firstTop?.x ?? 0,
    y: firstTop?.y ?? 0,
    w: firstTop?.w ?? 0,
    h: firstTop?.h ?? 0,
    hidden: false,
    locked: false,
    group_id: parent,
  }
  const next = nodes.map((n) => (topSet.has(n.id) ? { ...n, group_id: groupId } : n))
  // 组合节点插在"最后一个成员"之后（归一化会把它摆到子层后面）。
  const lastIdx = next.reduce((acc, n, i) => (topSet.has(n.id) ? i : acc), 0)
  next.splice(lastIdx + 1, 0, group)
  return normalizeGroups(next)
}

/** 取消组合（⌥⇧⌘G）：成员回到组合原来的层级，顺序不变；组合节点消失。 */
export function ungroup(nodes: PageNode[], id: string): PageNode[] | null {
  const group = nodes.find((n) => n.id === id)
  if (!group || group.kind !== 'group') return null
  const parent = group.group_id ?? null
  const next = nodes
    .filter((n) => n.id !== id)
    .map((n) => (n.group_id === id ? { ...n, group_id: parent } : n))
  return normalizeGroups(next)
}

/**
 * 重新组合（⌥⌘J）：把 `ids` 重新收进一个组合。用于"取消组合之后又想合回去"——
 * 调用方把上一次解组的成员 id 记着传进来。位置口径跟 `groupNodes` 一样。
 */
export function regroupNodes(nodes: PageNode[], ids: string[]): PageNode[] | null {
  const alive = ids.filter((id) => nodes.some((n) => n.id === id))
  if (alive.length < 2) return null
  return groupNodes(nodes, alive)
}

/** 重命名一枚节点（右栏标题行点着改 / 图层行改名都走它）。名字去空白，空串不写。 */
export function renameNode(nodes: PageNode[], id: string, name: string): PageNode[] | null {
  const cur = nodes.find((n) => n.id === id)
  if (!cur) return null
  const trimmed = name.trim()
  const nextName = trimmed === '' ? null : trimmed.slice(0, 60)
  if ((cur.name ?? null) === nextName) return null
  return nodes.map((n) => (n.id === id ? { ...n, name: nextName } : n))
}

/**
 * 整组移动（图层树里拖组合那一行）：把 `id` 这一撮（组合 = 自己 + 全部后代）搬到
 * **同一个父**的兄弟之间的第 `to` 个位置。
 *
 * `to` 按**面板序**（0 = 最前面，跟图层树从上到下一致）算 —— 面板是唯一的调用方，
 * 口径跟它对齐才不会来回换算。
 *
 * 拖动**不改归属**：换父靠成组 / 取消组合，所以这里只在兄弟之间换位置；组合的
 * 后代不用自己搬（`normalizeGroups` 会按 `group_id` 重新把它们收成连续一段）。
 */
export function moveBlock(nodes: PageNode[], id: string, to: number): PageNode[] | null {
  const node = nodes.find((n) => n.id === id)
  if (!node) return null
  const parent = node.group_id ?? null
  const siblings = nodes.filter((n) => (n.group_id ?? null) === parent)
  const panel = [...siblings].reverse() // 面板序：第一项 = 最前面
  const from = panel.findIndex((n) => n.id === id)
  if (from < 0) return null
  const at = Math.max(0, Math.min(panel.length, Math.round(to)))
  if (at === from || at === from + 1) return null
  const rest = panel.filter((n) => n.id !== id)
  const insertAt = at > from ? at - 1 : at
  const nextPanel = [...rest.slice(0, insertAt), node, ...rest.slice(insertAt)]
  const nextArray = [...nextPanel].reverse() // 回到数组序（靠后 = 更上）
  // 把这撮兄弟按新顺序写回它们原来占的槽位；后代留给 normalizeGroups 重新收拢。
  const slots: number[] = []
  nodes.forEach((n, i) => {
    if ((n.group_id ?? null) === parent) slots.push(i)
  })
  const next = [...nodes]
  slots.forEach((slot, i) => {
    next[slot] = nextArray[i]
  })
  return normalizeGroups(next)
}

/** 图层树的一行（`DashLeftPanel` 渲染它）。 */
export interface LayerRow {
  node: PageNode
  /** 缩进层级（0 = 顶层）。**只有左边那截跟着缩**，右侧的数字与按钮不缩
   *  （用户："不管是什么层级的所有的数字和移动的按钮，都靠右对齐，并且没有缩进"）。 */
  depth: number
  /** 有子层（组合才有） */
  hasChildren: boolean
  /** **直接**子层数量（用户："靠右对齐展示有几个下属的一级图层"） */
  count: number
  expanded: boolean
}

/**
 * 图层树的行，**面板序**（第一行 = 最前面，跟原来的图层列表同一个口径）。
 *
 * 顺序口径：数组靠后 = 更上 = 面板更靠前。所以每一层都按数组**反序**走；
 * 组合那一行排在**它的子层上面**（数组里组合节点在子层之后，反序自然就在前面）。
 *
 * - 只展开 `expanded` 里的组合；收起的组合只出一行；
 * - `query` 非空 = 搜索：命中行的**祖先链**一并保留（否则结果看不出层级），
 *   命中的组合自动展开；大小写不敏感。
 */
export function layerRows(nodes: PageNode[], expanded: Set<string>, query = ''): LayerRow[] {
  const q = query.trim().toLowerCase()
  const hit = (n: PageNode) => nodeLabel(n).toLowerCase().includes(q)
  /** 这一撮（含自己）里有没有命中 —— 搜索时决定要不要留这一行 */
  const subtreeHits = (n: PageNode): boolean => {
    if (hit(n)) return true
    return descendantIds(nodes, n.id).some((did) => {
      const d = nodes.find((x) => x.id === did)
      return !!d && hit(d)
    })
  }

  const out: LayerRow[] = []
  const walk = (parent: string | null, force = false, depth = 0) => {
    const kids = childrenOf(nodes, parent).reverse() // 面板序
    for (const n of kids) {
      const self = hit(n)
      // `force` = 上面那个组合自己命中了：整棵子树都留着（看得见它里面有什么）
      if (q && !force && !self && !subtreeHits(n)) continue
      const own = childrenOf(nodes, n.id)
      const isGroup = n.kind === 'group'
      const open = isGroup && (q ? true : expanded.has(n.id))
      out.push({
        node: n,
        depth,
        hasChildren: own.length > 0,
        count: own.length,
        expanded: open,
      })
      if (open) walk(n.id, force || (q !== '' && self), depth + 1)
    }
  }
  walk(null)
  return out
}

/** 一棵图层树的分支：一行 + 它这一层的子层（`layerBranches` 从拍平的行数组折出来）。 */
export interface LayerBranch extends LayerRow {
  children: LayerBranch[]
}

/**
 * 拍平的行 → **嵌套**的树（2026-11-09）。
 *
 * 展开 / 收起的动画要"把左边那套搬过来"（用户 2026-11-09："能不能直接把左边的搬过来"）：
 * 侧栏是**每个项目一个容器**，容器 `max-height: 0 → scrollHeight` + 淡入（`useCollapseAnim`）。
 * 拍平的行数组没有"一个组合的高度"可过渡，所以先把行按 `depth` 折回嵌套结构 ——
 * 组合的**子层**于是有了自己的容器，能挂同一条 WAAPI 动画。
 *
 * 行的顺序、可见性、`expanded` 仍全部由 `layerRows` 决定（搜索 / 收起 / 面板序都在那边），
 * 这里只换形状、不改语义：连续的行里 `depth` 变大就是上一层那行的孩子。
 */
export function layerBranches(rows: LayerRow[]): LayerBranch[] {
  const roots: LayerBranch[] = []
  const stack: LayerBranch[] = []
  for (const row of rows) {
    const branch: LayerBranch = { ...row, children: [] }
    while (stack.length > 0 && stack[stack.length - 1]!.depth >= row.depth) stack.pop()
    const parent = stack[stack.length - 1]
    if (parent) parent.children.push(branch)
    else roots.push(branch)
    stack.push(branch)
  }
  return roots
}
