/**
 * Canvas patch — the only way the agent may change a page (P7).
 *
 * Two rules shape this module:
 *
 * 1. **A patch is validated before anything is applied, and it applies whole or
 *    not at all.** A half-applied patch is worse than a refused one: the user
 *    would have to work out which half landed. Unknown node ids, non-finite
 *    numbers and unknown ops are all refused up front.
 * 2. **Locked nodes are not touched.** `locked` in this app means "position and
 *    size are not editable" (AGENTS/domain), and the user set it deliberately —
 *    so geometry and removal skip locked nodes and *report* the skip rather than
 *    silently doing it or failing the whole patch over one node. 改名 / 显隐 /
 *    改样式不受锁定影响（它们不是位置与尺寸）。
 *
 * 2026-11-20 补了三类操作，让"可视化"能改到组件本身：`style`（文本 / 图片 /
 * 分割线的属性与填充，值域在 `nodeStylePatch`）、`group` / `ungroup`（复用画布的
 * 组合纯函数，矩形与成员归属由 `normalizeGroups` 收口）。图表属性不在这里：
 * 它是一份 `ChartNodeSpec`，有专门的 `create_chart` / `update_chart`。
 *
 * Pure: no store, no DOM. The caller decides what to do with the result (in the
 * app, that is `commitEdit`, so an AI edit lands on the same undo stack as a
 * human one).
 */
import type { PageNode, PageSettings } from '../pageLayoutApi'
import { duplicateNode, makeNode, nodeLabel } from '../pageEditor/nodes'
import { groupNodes, ungroup } from '../pageEditor/groups'
import type { CanvasChange } from '../../contracts/canvas'
import { applyNodeStyle, describeNodeStyle, parseFill, parseNodeStyle } from './nodeStylePatch'

/** 可以新建的组件类型（组合不由 AI 直接建，它需要成员归属的语义）。 */
export type AddKind = 'text' | 'image' | 'divider'

/** Ops the model may ask for. Deliberately small. */
export type CanvasOp =
  | { op: 'add'; kind: AddKind; dir?: 'h' | 'v'; text?: string }
  | { op: 'move'; id: string; x: number; y: number }
  | { op: 'resize'; id: string; w: number; h: number }
  | { op: 'rename'; id: string; name: string }
  | { op: 'remove'; id: string }
  | { op: 'set'; id: string; hidden?: boolean; locked?: boolean }
  /** 改组件自己的属性（文本 / 图片 / 分割线）；图表属性走 `update_chart`。 */
  | { op: 'style'; id: string; style: Record<string, unknown>; fill?: string | null }
  /** 成组（≥2 枚）：组合节点插在成员之后，矩形 = 成员并集。 */
  | { op: 'group'; ids: string[]; name?: string }
  | { op: 'ungroup'; id: string }
  /** 复制一枚组件（偏移 24px、自动编号；图表也适用 —— 复制后可用 update_chart 改通道）。 */
  | { op: 'duplicate'; id: string }

export interface PatchLine {
  op: CanvasOp['op']
  /** Human-readable, for the confirmation card. */
  label: string
}

export interface PatchResult {
  nodes: PageNode[]
  lines: PatchLine[]
  /** 因为锁定而被跳过的节点（如实告诉模型，别装作改成了）。 */
  skippedLocked: string[]
  changes: CanvasChange[]
}

/** One patch may not rewrite an unbounded page. */
export const MAX_OPS = 50

const ADDABLE: AddKind[] = ['text', 'image', 'divider']
/** 坐标上限：页面尺寸是几千像素量级，10 万足够宽松又能挡住离谱值。 */
const MAX_COORD = 100_000

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const finiteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/**
 * Parse + validate raw tool arguments into ops.
 *
 * Strict on purpose: this is the boundary between "a language model produced
 * JSON" and "the user's page". Everything that is not understood is an error,
 * not something to guess at.
 */
export function parseOps(raw: unknown): CanvasOp[] {
  if (!Array.isArray(raw)) {
    throw new Error('patch 必须是一个操作数组')
  }
  if (raw.length === 0) {
    throw new Error('patch 里没有任何操作')
  }
  if (raw.length > MAX_OPS) {
    throw new Error(`一次最多 ${MAX_OPS} 个操作（收到 ${raw.length} 个）`)
  }

  return raw.map((item, i) => {
    if (!isPlainObject(item)) throw new Error(`第 ${i} 个操作不是对象`)
    const op = item['op']
    const needId = (): string => {
      const id = item['id']
      if (typeof id !== 'string' || id.length === 0) {
        throw new Error(`第 ${i} 个操作缺少 id`)
      }
      return id
    }
    const needNumber = (key: string): number => {
      const v = item[key]
      if (!finiteNumber(v) || Math.abs(v) > MAX_COORD) {
        throw new Error(`第 ${i} 个操作的 ${key} 不是合法数值`)
      }
      return v
    }

    switch (op) {
      case 'add': {
        const kind = item['kind']
        if (typeof kind !== 'string' || !ADDABLE.includes(kind as AddKind)) {
          throw new Error(`第 ${i} 个 add 的 kind 不支持（只接受 text / image / divider）`)
        }
        const dir = item['dir']
        if (dir !== undefined && dir !== 'h' && dir !== 'v') {
          throw new Error(`第 ${i} 个 add 的 dir 只能是 h 或 v`)
        }
        const text = item['text']
        if (text !== undefined && typeof text !== 'string') {
          throw new Error(`第 ${i} 个 add 的 text 必须是字符串`)
        }
        return {
          op: 'add',
          kind: kind as AddKind,
          dir: dir as 'h' | 'v' | undefined,
          text: text as string | undefined,
        }
      }
      case 'move':
        return { op: 'move', id: needId(), x: needNumber('x'), y: needNumber('y') }
      case 'resize':
        return { op: 'resize', id: needId(), w: needNumber('w'), h: needNumber('h') }
      case 'rename': {
        const name = item['name']
        if (typeof name !== 'string' || name.trim().length === 0) {
          throw new Error(`第 ${i} 个 rename 的 name 不能为空`)
        }
        return { op: 'rename', id: needId(), name: name.trim().slice(0, 60) }
      }
      case 'remove':
        return { op: 'remove', id: needId() }
      case 'set': {
        const hidden = item['hidden']
        const locked = item['locked']
        if (hidden === undefined && locked === undefined) {
          throw new Error(`第 ${i} 个 set 既没给 hidden 也没给 locked`)
        }
        if (hidden !== undefined && typeof hidden !== 'boolean') {
          throw new Error(`第 ${i} 个 set 的 hidden 必须是布尔`)
        }
        if (locked !== undefined && typeof locked !== 'boolean') {
          throw new Error(`第 ${i} 个 set 的 locked 必须是布尔`)
        }
        return {
          op: 'set',
          id: needId(),
          hidden: hidden as boolean | undefined,
          locked: locked as boolean | undefined,
        }
      }
      case 'style': {
        const style = item['style']
        if (!isPlainObject(style) || Object.keys(style).length === 0) {
          throw new Error(`第 ${i} 个 style 缺少属性对象`)
        }
        // 具体值域要看组件类型（图片 vs 文本），留到 apply 时按目标节点校验。
        const fill = item['fill']
        if (fill !== undefined && fill !== null && typeof fill !== 'string') {
          throw new Error(`第 ${i} 个 style 的 fill 必须是字符串或 null`)
        }
        const parsedFill = fill === undefined ? undefined : parseFill(fill)
        return { op: 'style', id: needId(), style, fill: parsedFill }
      }
      case 'group': {
        const ids = item['ids']
        if (!Array.isArray(ids) || ids.length < 2) {
          throw new Error(`第 ${i} 个 group 至少要给两枚组件 id`)
        }
        const list = ids.map((v) => {
          if (typeof v !== 'string' || !v) throw new Error(`第 ${i} 个 group 的 ids 里有空 id`)
          return v
        })
        if (new Set(list).size !== list.length) {
          throw new Error(`第 ${i} 个 group 的 ids 重复了`)
        }
        const name = item['name']
        if (name !== undefined && typeof name !== 'string') {
          throw new Error(`第 ${i} 个 group 的 name 必须是字符串`)
        }
        return {
          op: 'group',
          ids: list,
          name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 60) : undefined,
        }
      }
      case 'ungroup':
        return { op: 'ungroup', id: needId() }
      case 'duplicate':
        return { op: 'duplicate', id: needId() }
      default:
        throw new Error(`第 ${i} 个操作的 op 不认识：${String(op)}`)
    }
  })
}

/** 人话摘要，给确认卡片用（也是给用户看的那一份）。 */
export function summarizePatch(lines: PatchLine[], skippedLocked: string[]): string {
  const counts = new Map<PatchLine['op'], number>()
  for (const line of lines) counts.set(line.op, (counts.get(line.op) ?? 0) + 1)
  const names: Record<PatchLine['op'], string> = {
    add: '新增',
    move: '移动',
    resize: '改尺寸',
    rename: '改名',
    remove: '删除',
    set: '显隐/锁定',
    style: '改样式',
    group: '成组',
    ungroup: '解组',
    duplicate: '复制',
  }
  const parts = [...counts.entries()].map(([op, n]) => `${names[op]} ${n}`)
  if (skippedLocked.length > 0) parts.push(`跳过锁定 ${skippedLocked.length}`)
  return parts.join(' · ')
}

/**
 * Apply ops to a node list. Throws before returning anything if the patch
 * cannot be applied whole (unknown ids, etc.).
 */
export function applyOps(
  nodes: readonly PageNode[],
  ops: readonly CanvasOp[],
  page: PageSettings,
): PatchResult {
  // 先整体校验 id：任何一个 id 不存在就整份拒绝，不做"部分成功"。
  const byId = new Map(nodes.map((n) => [n.id, n]))
  for (const op of ops) {
    const ids = op.op === 'add' ? [] : op.op === 'group' ? op.ids : [op.id]
    for (const id of ids) {
      if (!byId.has(id)) throw new Error(`页面上没有 id 为 ${id} 的组件`)
    }
  }

  let current: PageNode[] = [...nodes]
  const lines: PatchLine[] = []
  const skippedLocked: string[] = []
  const changes: CanvasChange[] = []
  const rectOf = (n: PageNode) => ({ x: n.x, y: n.y, w: n.w, h: n.h })

  for (const op of ops) {
    if (op.op === 'add') {
      // `makeNode` 自己找空位并按画布夹取 —— 模型不必猜坐标，也就不会摆到画布外面。
      const made = makeNode(op.kind, page, current, { dir: op.dir })
      let node = made.node
      if (op.kind === 'text' && op.text !== undefined && op.text.trim() !== '') {
        node = { ...node, props: { ...(node.props as object), text: op.text } as PageNode['props'] }
      }
      // `made.nodes` 已经 = 当前列表 + 新节点；把最后那枚换成可能改过 props 的版本。
      current = [...made.nodes.slice(0, -1), node]
      lines.push({ op: 'add', label: `${nodeLabel(node)}（新增）` })
      changes.push({ id: node.id, kind: 'add', rect: rectOf(node), label: nodeLabel(node) })
      continue
    }

    if (op.op === 'group') {
      const next = groupNodes(current, op.ids)
      if (!next) throw new Error('成组失败：这些 id 里没有两枚能一起成组的组件')
      const made = next.find((n) => n.kind === 'group' && !current.some((c) => c.id === n.id))
      if (!made) throw new Error('成组失败：没有生成组合节点')
      const named = op.name ? { ...made, name: op.name } : made
      current = next.map((n) => (n.id === made.id ? named : n))
      lines.push({ op: 'group', label: `${op.ids.length} 枚组件 → ${nodeLabel(named)}` })
      changes.push({ id: named.id, kind: 'add', rect: rectOf(named), label: nodeLabel(named) })
      continue
    }

    const target = current.find((n) => n.id === op.id)
    if (!target) throw new Error(`页面上没有 id 为 ${op.id} 的组件`)

    // 锁定只管几何与删除；改名/显隐照旧（锁定在仓库里的语义就是"位置与尺寸不可改"）。
    const geometryOrRemoval = op.op === 'move' || op.op === 'resize' || op.op === 'remove'
    if (geometryOrRemoval && target.locked) {
      skippedLocked.push(nodeLabel(target))
      continue
    }

    switch (op.op) {
      case 'move':
        current = current.map((n) => (n.id === op.id ? { ...n, x: op.x, y: op.y } : n))
        lines.push({ op: 'move', label: `${nodeLabel(target)} → (${op.x}, ${op.y})` })
        changes.push({
          id: op.id,
          kind: 'update',
          rect: { x: op.x, y: op.y, w: target.w, h: target.h },
          label: nodeLabel(target),
        })
        break
      case 'resize':
        current = current.map((n) => (n.id === op.id ? { ...n, w: op.w, h: op.h } : n))
        lines.push({ op: 'resize', label: `${nodeLabel(target)} → ${op.w}×${op.h}` })
        changes.push({
          id: op.id,
          kind: 'update',
          rect: { x: target.x, y: target.y, w: op.w, h: op.h },
          label: nodeLabel(target),
        })
        break
      case 'rename':
        current = current.map((n) => (n.id === op.id ? { ...n, name: op.name } : n))
        lines.push({ op: 'rename', label: `${nodeLabel(target)} → ${op.name}` })
        changes.push({ id: op.id, kind: 'update', rect: rectOf(target), label: nodeLabel(target) })
        break
      case 'remove':
        current = current.filter((n) => n.id !== op.id)
        lines.push({ op: 'remove', label: `${nodeLabel(target)}（删除）` })
        changes.push({ id: op.id, kind: 'remove', rect: rectOf(target), label: nodeLabel(target) })
        break
      case 'style': {
        if (target.kind === 'analysis') {
          throw new Error(`「${nodeLabel(target)}」是图表，样式请用 update_chart`)
        }
        const style = parseNodeStyle(op.style, target.kind)
        const props = applyNodeStyle(target, style)
        current = current.map((n) =>
          n.id === op.id ? { ...n, props, fill: op.fill === undefined ? n.fill : op.fill } : n,
        )
        lines.push({
          op: 'style',
          label: `${nodeLabel(target)}：${describeNodeStyle(style, op.fill)}`,
        })
        changes.push({ id: op.id, kind: 'update', rect: rectOf(target), label: nodeLabel(target) })
        break
      }
      case 'ungroup': {
        const next = ungroup(current, op.id)
        if (!next) throw new Error(`页面上没有 id 为 ${op.id} 的组合`)
        current = next
        lines.push({ op: 'ungroup', label: `${nodeLabel(target)}（解散）` })
        changes.push({ id: op.id, kind: 'remove', rect: rectOf(target), label: nodeLabel(target) })
        break
      }
      case 'duplicate': {
        const made = duplicateNode(target, page, current)
        current = made.nodes
        lines.push({ op: 'duplicate', label: `${nodeLabel(target)} → ${nodeLabel(made.node)}` })
        changes.push({
          id: made.node.id,
          kind: 'add',
          rect: rectOf(made.node),
          label: nodeLabel(made.node),
        })
        break
      }
      case 'set':
        current = current.map((n) =>
          n.id === op.id
            ? {
                ...n,
                hidden: op.hidden ?? n.hidden,
                locked: op.locked ?? n.locked,
              }
            : n,
        )
        lines.push({
          op: 'set',
          label: `${nodeLabel(target)} → ${op.hidden !== undefined ? (op.hidden ? '隐藏' : '显示') : ''}${
            op.locked !== undefined ? (op.locked ? '锁定' : '解锁') : ''
          }`,
        })
        changes.push({ id: op.id, kind: 'update', rect: rectOf(target), label: nodeLabel(target) })
        break
    }
  }

  return { nodes: current, lines, skippedLocked, changes }
}
