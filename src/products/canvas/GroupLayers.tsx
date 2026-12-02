import { useMemo, useRef } from 'react'
import type { PageNode } from '../../lib/pageLayoutApi'
import { descendantIds, layerBranches, layerRows } from '../../lib/pageEditor/groups'
import { LayerTree, type LayerRowCtx } from './LayerTree'
import { useLayerReorder } from './useLayerReorder'

/**
 * 组合面板里的那一坨图层（用户 2026-11-10："下面也不要草草显示组合了，显示每个组件，
 * 直接把图层那一坨搬过来就好，但是只显示组合里的内容和层级"）。
 *
 * **复用 `LayerTree`，不复制行**：行的长相（类型图标 / 名字 / 组合那枚开合图标 / 计数 /
 * 锁定 / 可视 / 缩进 / 展开动画）全在那一份里，这里只做两件事 ——
 * ① 把「这一个组合的子树」当成一棵独立的树：直接子层的 `group_id` 抹平成 `null`，
 *    于是它们成为 depth 0 的根，缩进从 0 起（跟「图层」页签里看到的层级一致，不会平白多一级）；
 * ② 给行一片 `ctx`：点行 = 选中（与图层面板同一个手势：再点一次取消）、组合那枚图标 = 开合，
 *    展开集与图层面板**共用同一份**（`collapsedLayers`），两处不会各开各的。
 *
 * **拖动排序不在这里**：图层顺序的唯一入口是「图层」页签（一处动作一处入口），
 * 这一块是"看 + 选"。
 */
export interface GroupLayersProps {
  /** 被选中的那枚组合节点。 */
  group: PageNode
  /** 整页的节点（要按 `group_id` 找出这棵子树）。 */
  nodes: PageNode[]
  selection: string[]
  onSelect: (ids: string[]) => void
  onToggleLock: (id: string) => void
  onToggleHidden: (id: string) => void
  /** 收起的组合集合（与「图层」页签同一份）。 */
  collapsed: ReadonlySet<string>
  onCollapsedChange: (next: Set<string>) => void
  /** 拖动排序（用户 2026-11-10："这里的拖动调整顺序怎么删掉了，补上，样式也跟图层的一样"）。 */
  onReorder: (id: string, to: number) => void
}

export function GroupLayers({
  group,
  nodes,
  selection,
  onSelect,
  onToggleLock,
  onToggleHidden,
  collapsed,
  onCollapsedChange,
  onReorder,
}: GroupLayersProps) {
  /** 这个组合的子树，**直接子层提成根**（见文件头 ①）。 */
  const scoped = useMemo(() => {
    const inside = new Set(descendantIds(nodes, group.id))
    return nodes
      .filter((n) => inside.has(n.id))
      .map((n) => ((n.group_id ?? null) === group.id ? { ...n, group_id: null } : n))
  }, [nodes, group.id])

  /** 展开集由「收起集」反推（与 `DashLeftPanel` 同一条口径：默认全展开）。 */
  const expanded = useMemo(
    () =>
      new Set(scoped.filter((n) => n.kind === 'group' && !collapsed.has(n.id)).map((n) => n.id)),
    [scoped, collapsed],
  )
  const branches = useMemo(() => layerBranches(layerRows(scoped, expanded)), [scoped, expanded])

  /**
   * 点行 = 只选它；**再点一次取消选中**（同 `DashLeftPanel.selectRow`）。
   * 按住 Shift / ⌘ / Ctrl = 加选 / 去选（与画布、与「图层」页签同一个配方）。
   */
  const pick = (id: string, additive = false) => {
    if (additive) {
      onSelect(selection.includes(id) ? selection.filter((s) => s !== id) : [...selection, id])
      return
    }
    const only = selection.length === 1 && selection[0] === id
    onSelect(only ? [] : [id])
  }

  const listRef = useRef<HTMLDivElement | null>(null)
  /**
   * 拖动排序与「图层」页签是**同一份手势**（`useLayerReorder`：window 收尾、虚影带作用域链、
   * 插入位只在同一个父的兄弟之间算、阈值判点选），所以样式与手感逐帧一致。
   * 传的是**整页 nodes**：判"同一个父"要看真实的 `group_id`（这一份显示用的是重挂过的子树）。
   * 点选也归这个手势（松手时判"没拖过"）—— 所以外面不能再挂 onClick，否则一次点击会选两回。
   */
  const { drag, onRowPointerDown } = useLayerReorder({
    nodes,
    listRef,
    onReorder,
    onTap: (id, additive) => pick(id, additive),
  })

  const ctx: LayerRowCtx = {
    selection,
    dragId: drag?.id ?? null,
    onPointerDown: onRowPointerDown,
    /* 键盘（Enter / 空格）走同一条选中 */
    onSelect: (n) => pick(n.id),
    onToggle: (id) => {
      const next = new Set(collapsed)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      onCollapsedChange(next)
    },
    onToggleLock,
    onToggleHidden,
  }

  return (
    <div className="left--pane group-layers">
      <div className="list-rows" ref={listRef}>
        <LayerTree branches={branches} ctx={ctx} />
        {drag && <div className="layer-drop" style={{ top: drag.lineY }} aria-hidden />}
      </div>
    </div>
  )
}
