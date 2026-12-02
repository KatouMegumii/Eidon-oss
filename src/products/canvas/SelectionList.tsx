import { useMemo } from 'react'
import { childrenOf, type LayerBranch } from '../../lib/pageEditor/groups'
import type { PageNode } from '../../lib/pageLayoutApi'
import { LayerTree, type LayerRowCtx } from './LayerTree'

/**
 * 多选面板里的那一份**清单**（用户 2026-11-10："现在 n 个组件已选中改成具体的 list"）。
 *
 * 标题行说的是"几枚"，这里说"是哪几枚"——所以主体就是**被选中那几枚的行**，
 * 行本身仍由 `LayerTree` 画（类型图标 / 名字 / 组合那枚计数），不另写一套外观。
 *
 * **只读**（同一天："选中的时候，右边这些展示即可，不需要可以操作"）：行不是按钮、
 * 不接手势、行末不画锁定 / 可视。要动层级与状态，入口仍是「图层」页签
 * （一处动作一处入口）——这里回答的是"我选了什么"，不是"我要改什么"。
 */
export interface SelectionListProps {
  /** 整页节点（用来按选中集取行、以及数组合的直接子层）。 */
  nodes: PageNode[]
  selection: string[]
}

export function SelectionList({ nodes, selection }: SelectionListProps) {
  const branches = useMemo<LayerBranch[]>(
    () =>
      nodes
        .filter((n) => selection.includes(n.id))
        .reverse() // 面板序（与「图层」页签同一条：数组靠后 = 更上 = 更靠前）
        .map((n) => ({
          node: n,
          depth: 0,
          hasChildren: false,
          count: childrenOf(nodes, n.id).length,
          expanded: false,
          children: [],
        })),
    [nodes, selection],
  )

  const ctx: LayerRowCtx = { selection, readOnly: true }

  return (
    <div className="left--pane selection-list">
      <div className="list-rows">
        <LayerTree branches={branches} ctx={ctx} />
      </div>
    </div>
  )
}
