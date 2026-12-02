import { describe, it, expect } from 'vitest'
import type { NodeKind, PageNode } from '../pageLayoutApi'
import {
  childCount,
  childrenOf,
  clickSelection,
  descendantIds,
  expandSelection,
  groupNodes,
  groupOfSelection,
  layerBranches,
  layerRows,
  moveBlock,
  normalizeGroups,
  outermostId,
  regroupNodes,
  renameNode,
  subtreeIds,
  GROUP_PAD,
  ungroup,
  ancestorChain,
  drillSelection,
  editSelection,
} from './groups'
import { nodeLabel } from './nodes'

/**
 * 组合的纯逻辑（2026-10-13 补全「组合」时新增）。
 *
 * 这些用例钉的是**两条不变量**与几条用户点名的口径：
 * ① 同一组合的后代在数组里连续；② 组合矩形 = 后代并集；
 * 还有"直接子层数量""整组拖动不改归属""点成员 = 整组进选中集"。
 */
const n = (id: string, kind: NodeKind, over: Partial<PageNode> = {}): PageNode =>
  ({
    id,
    kind,
    props:
      kind === 'text' ? { text: id, size: 16, weight: 400, color: '#000000', align: 'left' } : {},
    name: id,
    x: 0,
    y: 0,
    w: 100,
    h: 50,
    hidden: false,
    locked: false,
    group_id: null,
    ...over,
  }) as PageNode

describe('pageEditor/groups · 树与计数', () => {
  it('子层 / 后代 / 自己那一撮', () => {
    const g1 = n('g1', 'group')
    const a = n('a', 'text', { group_id: 'g1' })
    const g2 = n('g2', 'group', { group_id: 'g1' })
    const b = n('b', 'image', { group_id: 'g2' })
    const root = n('r', 'text')
    const nodes = [a, b, g2, g1, root]

    expect(childrenOf(nodes, null).map((x) => x.id)).toEqual(['g1', 'r'])
    expect(childrenOf(nodes, 'g1').map((x) => x.id)).toEqual(['a', 'g2'])
    // 计数只算**直接**子层（用户："有几个下属的一级图层"）
    expect(childCount(nodes, 'g1')).toBe(2)
    expect(childCount(nodes, 'g2')).toBe(1)
    expect(descendantIds(nodes, 'g1').sort()).toEqual(['a', 'b', 'g2'])
    expect(subtreeIds(nodes, 'g1').sort()).toEqual(['a', 'b', 'g1', 'g2'])
    // 最外层祖先
    expect(outermostId(nodes, 'b')).toBe('g1')
    expect(outermostId(nodes, 'r')).toBe('r')
  })

  it('点组合里的成员 = 选中**最外层组合**（高亮只亮组合）；钻取靠再点一下', () => {
    const g1 = n('g1', 'group')
    const a = n('a', 'text', { group_id: 'g1' })
    const b = n('b', 'image', { group_id: 'g1' })
    const nodes = [a, b, g1]
    // 第一下：最外层组合（不是它的成员）
    expect(clickSelection(nodes, 'a')).toEqual(['g1'])
    expect(drillSelection(nodes, 'a', [])).toEqual(['g1'])
    // 第二下：钻进子层
    expect(drillSelection(nodes, 'a', ['g1'])).toEqual(['a'])
    // 已经钻到底：再点不变（不在"组 ↔ 子层"之间来回跳）
    expect(drillSelection(nodes, 'a', ['a'])).toEqual(['a'])
    // 散件照旧
    expect(clickSelection([n('x', 'text')], 'x')).toEqual(['x'])
    expect(expandSelection(nodes, ['a'])).toEqual(['g1'])
    // "要一起动的那一撮"= 组合 + 全部后代（高亮不认它，拖动 / 缩放 / 对齐认它）
    expect(editSelection(nodes, ['g1']).sort()).toEqual(['a', 'b', 'g1'])
    expect(ancestorChain(nodes, 'a')).toEqual(['g1', 'a'])
  })

  it('归一化：后代连续、组合矩形 = 后代并集、悬挂引用落回顶层', () => {
    const g1 = n('g1', 'group', { x: 0, y: 0, w: 1, h: 1 })
    const a = n('a', 'text', { group_id: 'g1', x: 10, y: 20, w: 100, h: 50 })
    const b = n('b', 'image', { group_id: 'g1', x: 200, y: 100, w: 100, h: 50 })
    const orphan = n('o', 'text', { group_id: 'nope' })
    const out = normalizeGroups([a, b, g1, orphan])
    // 悬挂引用 → 顶层
    expect(out.find((x) => x.id === 'o')!.group_id).toBeNull()
    // 组合排在子层之后（面板反序时组合那一行在子层上面）
    expect(out.map((x) => x.id)).toEqual(['a', 'b', 'g1', 'o'])
    // 矩形 = 后代并集 + 一圈 `GROUP_PAD`（用户："没给实际的组件留出一点边距，看起来观感不好"）
    expect(out.find((x) => x.id === 'g1')).toMatchObject({
      x: 10 - GROUP_PAD,
      y: 20 - GROUP_PAD,
      w: 290 + GROUP_PAD * 2,
      h: 130 + GROUP_PAD * 2,
    })
    // 没改动 → 同一个引用（不白白触发重渲染）
    const again = normalizeGroups(out)
    expect(again).toBe(out)
  })

  it('归一化兜住成环（A→B→A）', () => {
    const g1 = n('g1', 'group', { group_id: 'g2' })
    const g2 = n('g2', 'group', { group_id: 'g1' })
    const out = normalizeGroups([g1, g2])
    expect(out.every((x) => x.group_id === null)).toBe(true)
  })
})

describe('pageEditor/groups · 成组 / 解组 / 重新组合', () => {
  const three = () => [n('a', 'text'), n('b', 'text'), n('c', 'image')]

  it('成组：新建一枚组合，成员挂上去，组插在成员原来的位置', () => {
    const out = groupNodes(three(), ['a', 'b'])!
    const group = out.find((x) => x.kind === 'group')!
    expect(group.name).toBe('组合1')
    expect(out.filter((x) => x.group_id === group.id).map((x) => x.id)).toEqual(['a', 'b'])
    // 组合排在成员之后；没被选中的 c 还在顶层
    expect(out.map((x) => x.id)).toEqual(['a', 'b', group.id, 'c'])
    expect(out.find((x) => x.id === 'c')!.group_id).toBeNull()
  })

  it('成组：少于两枚不做（返回 null，不压撤销快照）', () => {
    expect(groupNodes(three(), ['a'])).toBeNull()
    expect(groupNodes(three(), [])).toBeNull()
  })

  it('成组：选中"祖先 + 后代"时只按祖先算（不会挂到自己下面）', () => {
    const inner = n('g1', 'group')
    const a = n('a', 'text', { group_id: 'g1' })
    const b = n('b', 'text')
    const out = groupNodes([a, inner, b], ['a', 'g1', 'b'])!
    const outer = out.find((x) => x.kind === 'group' && x.id !== 'g1')!
    expect(out.find((x) => x.id === 'g1')!.group_id).toBe(outer.id)
    expect(out.find((x) => x.id === 'b')!.group_id).toBe(outer.id)
    // 内层组没有被挂到外层组下面自己（不成环）
    expect(out.find((x) => x.id === 'g1')!.group_id).not.toBe('g1')
  })

  it('取消组合：成员回到组合原来的层级，组合节点消失', () => {
    const inner = n('g1', 'group')
    const a = n('a', 'text', { group_id: 'g1' })
    const b = n('b', 'text', { group_id: 'g1' })
    const out = ungroup([a, b, inner], 'g1')!
    expect(out.some((x) => x.id === 'g1')).toBe(false)
    expect(out.every((x) => x.group_id === null)).toBe(true)
    // 不是组合 → 返回 null
    expect(ungroup([n('a', 'text')], 'a')).toBeNull()
  })

  it('重新组合：把上一次解组的成员重新收成一个组合', () => {
    const inner = n('g1', 'group')
    const a = n('a', 'text', { group_id: 'g1' })
    const b = n('b', 'text', { group_id: 'g1' })
    const loose = ungroup([a, b, inner], 'g1')!
    const back = regroupNodes(loose, ['a', 'b'])!
    const group = back.find((x) => x.kind === 'group')!
    expect(back.filter((x) => x.group_id === group.id).map((x) => x.id)).toEqual(['a', 'b'])
    // 成员不够 / 都不在了 → null
    expect(regroupNodes(loose, ['a'])).toBeNull()
    expect(regroupNodes(loose, ['zz', 'yy'])).toBeNull()
  })

  it('选中集算"哪个组合"：同属一个组才认', () => {
    const g1 = n('g1', 'group')
    const g2 = n('g2', 'group')
    const a = n('a', 'text', { group_id: 'g1' })
    const b = n('b', 'text', { group_id: 'g1' })
    const c = n('c', 'text', { group_id: 'g2' })
    const nodes = [a, b, c, g1, g2]
    expect(groupOfSelection(nodes, ['a', 'b'])).toBe('g1')
    expect(groupOfSelection(nodes, ['a', 'c'])).toBeNull()
    expect(groupOfSelection(nodes, [])).toBeNull()
    // 顶层的散件不算任何组合
    expect(groupOfSelection([n('x', 'text')], ['x'])).toBeNull()
  })
})

describe('pageEditor/groups · 改名 / 图层树 / 整组拖动', () => {
  it('改名：去空白、空串等于清掉、没变就返回 null', () => {
    const nodes = [n('a', 'text')]
    expect(renameNode(nodes, 'a', '  封面 ')![0].name).toBe('封面')
    expect(renameNode(nodes, 'a', '   ')![0].name).toBeNull()
    expect(renameNode(nodes, 'a', 'a')).toBeNull()
    expect(renameNode(nodes, 'zz', 'x')).toBeNull()
  })

  it('图层树：面板序（第一行 = 最前面），组合行在子层**上面**，收起只出一行', () => {
    const g1 = n('g1', 'group')
    const a = n('a', 'text', { group_id: 'g1' })
    const b = n('b', 'text', { group_id: 'g1' })
    const top = n('t', 'image')
    // 数组序：靠后 = 更上。这里 t 在最上，组合那一段在下面
    const nodes = normalizeGroups([a, b, g1, top])
    const open = layerRows(nodes, new Set(['g1']))
    // 面板序 = 反序：t（最上）→ g1 → b → a（组内也是靠后的更上）
    expect(open.map((r) => r.node.id)).toEqual(['t', 'g1', 'b', 'a'])
    expect(open.find((r) => r.node.id === 'g1')).toMatchObject({
      hasChildren: true,
      count: 2,
      expanded: true,
    })
    const closed = layerRows(nodes, new Set())
    expect(closed.map((r) => r.node.id)).toEqual(['t', 'g1'])
    expect(closed.find((r) => r.node.id === 'g1')!.expanded).toBe(false)
  })

  it('图层树折成嵌套：连续行里 depth 变大就是上一层那行的孩子（动画要有容器可过渡）', () => {
    const g1 = n('g1', 'group')
    const a = n('a', 'text', { group_id: 'g1' })
    const g2 = n('g2', 'group', { group_id: 'g1' })
    const b = n('b', 'text', { group_id: 'g2' })
    const top = n('t', 'image')
    const nodes = normalizeGroups([a, g2, b, g1, top])
    // 面板序：t → g1 → g2 → b → a（组里套组，数组里靠后的更上）
    const rows = layerRows(nodes, new Set(['g1', 'g2']))
    expect(rows.map((r) => r.node.id)).toEqual(['t', 'g1', 'g2', 'b', 'a'])

    const tree = layerBranches(rows)
    // 顶层 = t 与 g1；g2 挂在 g1 下，b / a 也在 g1 下（g2 在 b 的上层）
    expect(tree.map((b) => b.node.id)).toEqual(['t', 'g1'])
    const g1b = tree[1]!
    expect(g1b.children.map((c) => c.node.id)).toEqual(['g2', 'a'])
    expect(g1b.children[0]!.children.map((c) => c.node.id)).toEqual(['b'])
    // 叶子没有孩子
    expect(tree[0]!.children).toEqual([])

    // 收起一个组合时 `layerRows` 只出一行 → 折出来的它没有孩子（容器照挂，见 `LayerTree`）
    const closed = layerBranches(layerRows(nodes, new Set(['g1'])))
    // g1 开着（g2 / a 都在），g2 自己收起：它那一行还在，孩子 b 不出了
    expect(closed[1]!.children.map((c) => c.node.id)).toEqual(['g2', 'a'])
    expect(closed[1]!.children[0]!.children).toEqual([])
    expect(layerBranches(layerRows(nodes, new Set())).map((b) => b.node.id)).toEqual(['t', 'g1'])
  })

  it('图层树：搜索按名字过滤，命中行的祖先链留着、命中的组合自动展开', () => {
    const g1 = n('g1', 'group', { name: '卡片组' })
    const a = n('a', 'text', { group_id: 'g1', name: '标题' })
    const b = n('b', 'text', { group_id: 'g1', name: '正文' })
    const nodes = normalizeGroups([a, b, g1])
    const rows = layerRows(nodes, new Set(), '标题')
    expect(rows.map((r) => r.node.id)).toEqual(['g1', 'a'])
    expect(rows[0]!.expanded).toBe(true)
    expect(layerRows(nodes, new Set(), '不存在')).toEqual([])
    // 搜组合名：整组都留下
    expect(layerRows(nodes, new Set(), '卡片').map((r) => r.node.id)).toEqual(['g1', 'b', 'a'])
  })

  it('整组拖动：只在同一父的兄弟之间换位置，后代跟着走（数组里仍连续）', () => {
    const g1 = n('g1', 'group')
    const a = n('a', 'text', { group_id: 'g1' })
    const b = n('b', 'text', { group_id: 'g1' })
    const top = n('t', 'image')
    const bottom = n('z', 'image')
    const nodes = normalizeGroups([a, b, g1, bottom, top])
    // 面板序 = 数组反序：top（最上）→ bottom → 组合（组内 b、a）
    expect(layerRows(nodes, new Set(['g1'])).map((r) => r.node.id)).toEqual([
      't',
      'z',
      'g1',
      'b',
      'a',
    ])
    // 把组合整组拖到**最前面**（面板序 0）
    const moved = moveBlock(nodes, 'g1', 0)!
    expect(layerRows(moved, new Set(['g1'])).map((r) => r.node.id)).toEqual([
      'g1',
      'b',
      'a',
      't',
      'z',
    ])
    // 后代仍连续、归属没变
    const ids = moved.map((x) => x.id)
    expect(ids.indexOf('g1') - ids.indexOf('a')).toBe(2)
    expect(moved.filter((x) => x.group_id === 'g1').map((x) => x.id)).toEqual(['a', 'b'])
    // 落回原位 → null
    expect(moveBlock(nodes, 'g1', 2)).toBeNull()
  })

  it('整组拖动**不改归属**：组里的成员只在组内换位置', () => {
    const g1 = n('g1', 'group')
    const a = n('a', 'text', { group_id: 'g1' })
    const b = n('b', 'text', { group_id: 'g1' })
    const nodes = normalizeGroups([a, b, g1])
    // 面板序：g1, b, a；把 a（面板最后）拖到最前
    const moved = moveBlock(nodes, 'a', 0)!
    expect(moved.every((x) => (x.id === 'g1' ? x.group_id === null : x.group_id === 'g1'))).toBe(
      true,
    )
    expect(layerRows(moved, new Set(['g1'])).map((r) => r.node.id)).toEqual(['g1', 'a', 'b'])
  })

  it('nodeLabel 优先用存下来的名字（老数据没名字才按类型兜底）', () => {
    expect(nodeLabel(n('a', 'text', { name: '文本1' }))).toBe('文本1')
    expect(
      nodeLabel(n('a', 'text', { name: null, props: { text: '九月经营概览' } as never })),
    ).toBe('九月经营概览')
    expect(nodeLabel(n('g', 'group', { name: null }))).toBe('组合')
  })
})
