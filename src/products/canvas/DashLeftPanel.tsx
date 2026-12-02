import { useMemo, useRef, useState } from 'react'
import type { PageNode } from '../../lib/pageLayoutApi'
import { LayerHead } from './LayerHead'
import { LayerTree, type LayerRowCtx } from './LayerTree'
import { layerBranches, layerRows } from '../../lib/pageEditor/groups'
import { useLayerReorder } from './useLayerReorder'

/**
 * DashLeftPanel — 图层面板：**只剩图层**（用户 2026-10-13："这个左边，其实只需要一个图层，
 * 其他的不要了"）。
 *
 * 它现在只画在**右侧「产物」栏的「图层」页签**里（用户 2026-11-09 定，2026-11-09 又确认
 * "把编辑器左栏那一份去掉"）：画布自己那条左栏不再有第二份。方块由 `CanvasArtifactsPanels`
 * portal 过去，同一份组件、同一份状态。
 *
 * 2026-10-13 第二轮（用户："正好结合右侧图层一起优化"）把这块重做成了**图层树**：
 * - 顶部**一行头**：靠左 `N 个图层`，靠右三枚 —— 搜索 / **全部收起** / **全部展开**
 *   （与左侧栏「项目」那一行同一套，用户 2026-11-09）；
 * - 组合**树状**展开内含的图层（支持组合套组合 / 组件）；
 * - 每一行组合**靠右**显示**直接子层数量**（用户："有几个下属的一级图层"——
 *   组里套的组只算 1，不算它里面那些）；
 * - 数字与行末两枚按钮一律靠右；层级靠**缩进**（`4 + depth × 24`，正好一个图标槽）；
 * - 组合那一行可以**整组拖**（拖动改的是优先级 = 图层顺序，不改归属）。
 *
 * 展开 / 收起的动画**就是左侧栏那一套**（用户 2026-11-09："能不能直接把左边的搬过来，
 * 这样体感一样"）：每个组合的子层有自己的容器，`useCollapseAnim`（`lib/anim.ts`）
 * 在 `max-height: 0 ↔ scrollHeight` 之间过渡 + 淡入 —— 与侧栏「项目 → 会话」逐帧同一条实现，
 * 不再是"每行自己长高"的 keyframe。
 *
 * 原来的三 tab（组件 / 图层 / 数据）在上一轮就收掉了：加组件搬到工具栏的「新增组件」下拉。
 */
export interface DashLeftPanelProps {
  nodes: PageNode[]
  selection: string[]
  onSelect: (ids: string[]) => void
  /**
   * 拖到第 `to` 个插入位（0..n，**同一父**的兄弟之间、面板序）。
   * **层级调整只有拖动这一条路**（用户 2026-10-13："图层层级的调整，全靠拖动实现"）——
   * 行里那两枚按钮让位给锁定 / 可视。
   */
  onReorderLayer: (id: string, to: number) => void
  /** 行里的锁定 / 可视（只作用这一枚；唯一入口从右栏搬到了这里） */
  onToggleLock: (id: string) => void
  onToggleHidden: (id: string) => void
  /** 组合的展开状态。给了就是受控（画布这一层拿着，两个落点显示同一份）。 */
  collapsed?: ReadonlySet<string>
  onCollapsedChange?: (next: Set<string>) => void
}

export function DashLeftPanel({
  nodes,
  selection,
  onSelect,
  onReorderLayer,
  onToggleLock,
  onToggleHidden,
  collapsed: collapsedProp,
  onCollapsedChange,
}: DashLeftPanelProps) {
  const [query, setQuery] = useState('')
  /** 展开的组合（收起的组合只出一行）。默认全展开 —— 刚成组就该看见里面。 */
  const [ownCollapsed, setOwnCollapsed] = useState<Set<string>>(new Set())
  const collapsed = collapsedProp ?? ownCollapsed
  const setCollapsed = (next: Set<string> | ((cur: Set<string>) => Set<string>)) => {
    const value = typeof next === 'function' ? next(new Set(collapsed)) : next
    if (onCollapsedChange) onCollapsedChange(value)
    else setOwnCollapsed(value)
  }

  const rows = useMemo(
    () => layerRows(nodes, expandedFrom(nodes, collapsed), query),
    [nodes, collapsed, query],
  )
  /**
   * 拍平的行折回嵌套（`layerBranches`）：每个组合的子层于是有自己的容器，
   * 展开动画直接复用侧栏那套 `useCollapseAnim`（见文件头）。
   */
  const tree = useMemo(() => layerBranches(rows), [rows])
  const groupIds = useMemo(() => nodes.filter((n) => n.kind === 'group').map((n) => n.id), [nodes])
  /**
   * 两枚"全部展开 / 全部收起"按当前状态**灰不灰**（三枚都在，见 `LayerHead`）：
   * - 还有收起的组合 → 「全部展开」可点；
   * - 还有展开的组合 → 「全部收起」可点。
   */
  const canExpand = groupIds.some((id) => collapsed.has(id))
  const canCollapse = groupIds.some((id) => !collapsed.has(id))

  const listRef = useRef<HTMLDivElement | null>(null)

  /**
   * 点一行 = 选中**它自己**（组合行选组合、子层行选那一枚子层）—— 图层树本来就是
   * 逐层可见的，所以这里不做画布上那套"先选整组"的钻取；想在画布上挑子层，
   * 就在画布上再点一下（PowerPoint 那套钻取），或者直接在这里点。
   *
   * **再点一次 = 取消选中**（用户 2026-11-09）。只认"这一行就是当前唯一的选中"：
   * 多选时点其中一行是"收窄到它"，不是取消 —— 那一下本来就是换个选中。
   * 键盘（Enter / 空格）走同一条，手感一致。
   *
   * **按住 Shift / ⌘ / Ctrl 点 = 加选 / 去选**（用户 2026-11-10："图层里，也应该支持按住
   * shift 点击图层行多选组件"）。配方与画布上点组件那条**同一个词**（`PageCanvas`：
   * `additive = shiftKey || ctrlKey || metaKey` → 已在选中集里就移出、否则并进去），
   * 于是"在画布上 Shift 点"和"在图层里 Shift 点"得到的是同一种选中集。
   */
  const selectRow = (n: PageNode, additive = false) => {
    if (additive) {
      onSelect(
        selection.includes(n.id) ? selection.filter((id) => id !== n.id) : [...selection, n.id],
      )
      return
    }
    const only = selection.length === 1 && selection[0] === n.id
    onSelect(only ? [] : [n.id])
  }

  /* 拖动排序的手势住在 `useLayerReorder`（组件面板的组合视图共用同一份，样式与手感必须一样）。 */
  const { drag, onRowPointerDown } = useLayerReorder({
    nodes,
    listRef,
    onReorder: onReorderLayer,
    onTap: (id, additive) => {
      const n = nodes.find((x) => x.id === id)
      if (n) selectRow(n, additive)
    },
  })

  const toggle = (id: string) => {
    setCollapsed((cur) => {
      const next = new Set(cur)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const expandAll = () => setCollapsed(new Set())
  const collapseAll = () => setCollapsed(new Set(groupIds))

  const ctx: LayerRowCtx = {
    selection,
    dragId: drag?.id ?? null,
    onPointerDown: onRowPointerDown,
    onSelect: selectRow,
    onToggle: toggle,
    onToggleLock,
    onToggleHidden,
  }

  return (
    <aside className="left left--pane">
      <div className="left-content">
        {/* 栏内那一行头 = 侧栏「项目」那一行：左「N 个图层」+ 右三枚，搜索点开才展开。 */}
        <LayerHead
          count={nodes.length}
          query={query}
          onQuery={setQuery}
          canExpand={canExpand}
          canCollapse={canCollapse}
          onExpandAll={expandAll}
          onCollapseAll={collapseAll}
        />

        <div className="layers-list" ref={listRef}>
          <LayerTree branches={tree} ctx={ctx} />
          {drag && <div className="layer-drop" style={{ top: drag.lineY }} aria-hidden />}
        </div>
      </div>
    </aside>
  )
}

/** 折叠集 → 展开集（`layerRows` 收展开集：默认全展开，收起的才进集合）。 */
function expandedFrom(nodes: PageNode[], collapsed: ReadonlySet<string>): Set<string> {
  return new Set(nodes.filter((n) => n.kind === 'group' && !collapsed.has(n.id)).map((n) => n.id))
}
