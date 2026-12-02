import {
  useCallback,
  useMemo,
  useRef,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react'

import { type CanvasMenuEntry } from './CanvasContextMenu'
import { buildMenuEntries } from './menuEntries'

// 工作台样式只在这条路由上加载（原来挂在 styles/index.css：全站首屏白背 118KB）
import { nodeLabel } from '../../lib/pageEditor/nodes'

import {
  groupNodes,
  groupOfSelection,
  moveBlock,
  regroupNodes,
  renameNode,
  subtreeIds,
  ungroup,
} from '../../lib/pageEditor/groups'
import { type UserGuide } from '../../lib/pageEditor/userGuides'
import { type PageLayout, type PageNode, type PageSettings } from '../../lib/pageLayoutApi'

/**
 * 画布的"选区与图层"动作（2026-10-22，判据 7）。
 *
 * 组合 / 解组 / 重新组合（⌥⌘G / ⌥⇧⌘G / ⌥⌘J）、节点改名、右键菜单的条目与派发、
 * 图层树拖行换位、以及"当前选中的是不是某个组合"。
 *
 * 全部动作都走**同一条** `commitEdit`（可撤销）—— 这也是为什么它跟页面其它部分
 * 只通过 `commitEdit` + `layoutRef` + `selection` 三个口子耦合。
 */
export function useCanvasGroups({
  layoutRef,
  layout,
  selection,
  setSelection,
  commitEdit,
  menu,
  guides,
  allLocked,
  hasClipboard,
  renamingNode,
  setRenamingNode,
  renameDraft,
  setRenameDraft,
  actions,
}: {
  layoutRef: RefObject<PageLayout | null>
  layout: PageLayout | null
  selection: string[]
  setSelection: Dispatch<SetStateAction<string[]>>
  commitEdit: (nodes: PageNode[], settings?: Partial<PageSettings>) => void
  menu: { guideId?: string } | null
  guides: UserGuide[]
  allLocked: boolean
  hasClipboard: boolean
  renamingNode: string | null
  setRenamingNode: (id: string | null) => void
  renameDraft: string
  setRenameDraft: (s: string) => void
  /** 菜单派发要调的页面动作（分组成一个对象，免得再加 9 个平铺参数）。 */
  actions: {
    closeMenu: () => void
    cutSelection: () => void
    copySelection: () => void
    pasteClipboard: () => void
    toggleLock: () => void
    /** 图层顺序（画布绘制顺序，不是对齐）。 */
    arrange: (to: 'front' | 'back' | 'forward' | 'backward') => void
    addUserGuide: (axis: 'v' | 'h') => void
    recolorGuide: (id: string, color: string) => void
    removeGuide: (id: string) => void
  }
}) {
  // ── 组合（⌥⌘G / ⌥⌘J / ⌥⇧⌘G）────────────────────────────────────────────
  /** 上一次解组的成员 id：给「重新组合」用（Figma 的 regroup 就是这个意思）。 */
  const lastUngrouped = useRef<string[]>([])

  const groupSelection = useCallback(() => {
    const cur = layoutRef.current
    if (!cur) return
    const next = groupNodes(cur.nodes, selection)
    if (!next) return
    commitEdit(next)
    /* 成组之后**选中那枚新组合**（与画布上点成员同一个手势：第一下选整组）。
       留着成员选中会出现"刚点完「组合」，右栏还写着多选组件"——右栏的组合面板压根不出现。 */
    const gid = groupOfSelection(next, selection)
    setSelection(gid ? [gid] : selection.slice())
  }, [commitEdit, selection, layoutRef, setSelection])

  const ungroupSelection = useCallback(() => {
    const cur = layoutRef.current
    if (!cur) return
    const gid = groupOfSelection(cur.nodes, selection)
    if (!gid) return
    lastUngrouped.current = subtreeIds(cur.nodes, gid).filter((id) => id !== gid)
    const next = ungroup(cur.nodes, gid)
    if (!next) return
    commitEdit(next)
    // 解组之后选中的还是原来那几枚成员（组合节点已经没了）
    setSelection(lastUngrouped.current)
  }, [commitEdit, selection, layoutRef, setSelection])

  const regroupSelection = useCallback(() => {
    const cur = layoutRef.current
    if (!cur) return
    const ids = selection.length >= 2 ? selection : lastUngrouped.current
    const next = regroupNodes(cur.nodes, ids)
    if (!next) return
    commitEdit(next)
    setSelection(ids.filter((id) => cur.nodes.some((n) => n.id === id)))
  }, [commitEdit, selection, layoutRef, setSelection])

  /** 打开改名弹窗（右栏标题行点名字 / 图层行都走它）。 */
  const startRename = useCallback(
    (id: string) => {
      const n = layoutRef.current?.nodes.find((x) => x.id === id)
      if (!n) return
      setRenameDraft(nodeLabel(n))
      setRenamingNode(id)
    },
    [layoutRef, setRenameDraft, setRenamingNode],
  )

  /** 弹窗里点了「确认」：改的是节点那一格 `name`，走同一条 commitEdit（可撤销）。 */
  const confirmRename = useCallback(() => {
    const id = renamingNode
    setRenamingNode(null)
    const cur = layoutRef.current
    if (!id || !cur) return
    const next = renameNode(cur.nodes, id, renameDraft)
    if (!next) return
    commitEdit(next)
  }, [commitEdit, renameDraft, renamingNode, layoutRef, setRenamingNode])

  const menuEntries = useMemo<CanvasMenuEntry[]>(
    () =>
      buildMenuEntries({
        guideId: menu?.guideId,
        guides,
        selection,
        allLocked,
        hasClipboard,
        nodes: layout?.nodes ?? [],
        lastUngroupedCount: lastUngrouped.current.length,
      }),
    [allLocked, guides, hasClipboard, layout?.nodes, menu?.guideId, selection],
  )

  const handleMenuPick = useCallback(
    (id: string, value?: string) => {
      switch (id) {
        case 'cut':
          actions.cutSelection()
          break
        case 'copy':
          actions.copySelection()
          break
        case 'paste':
          actions.pasteClipboard()
          break
        case 'lock':
          actions.toggleLock()
          break
        case 'group':
          groupSelection()
          break
        case 'regroup':
          regroupSelection()
          break
        case 'ungroup':
          ungroupSelection()
          break
        case 'front':
        case 'back':
        case 'forward':
        case 'backward':
          actions.arrange(id)
          break
        case 'guide-v':
          actions.addUserGuide('v')
          break
        case 'guide-h':
          actions.addUserGuide('h')
          break
        case 'guide-color':
          // 色块那种条目把颜色放在第二个参数上（普通项只有一个 id）
          if (menu?.guideId && value) actions.recolorGuide(menu.guideId, value)
          break
        case 'guide-clear':
          // 删的是右键命中的那一条（`menu.guideId`）；没命中就是灰的，点不到
          if (menu?.guideId) actions.removeGuide(menu.guideId)
          break
        default:
          break
      }
      actions.closeMenu()
    },
    [actions, groupSelection, menu?.guideId, regroupSelection, ungroupSelection],
  )
  /**
   * 图层顺序 = **画布绘制顺序**（`canvas_nodes.ord` 就是数组下标，"越大越上"，见
   * `lib/pageEditor/layers.ts`）。面板显示的是它的反序（第一行 = 最前面），所以这里的
   * 输入输出都要在"面板序"与"存储序"之间翻一次。顺序变化走 `commitEdit`：跟拖动/加删
   * 同一条路，撤销一步能回到原来的层叠。
   */
  /**
   * 图层树里拖一行（2026-10-13 加组合后换的这一条）：`to` 是**面板序**里的插入位。
   *
   * 组合要**整组搬**（自己 + 全部后代），而且只在同一个父的兄弟之间换位置 ——
   * 换父靠成组 / 取消组合，拖动不改归属。两件事都在 `moveBlock` 里。
   */
  const moveLayerBlock = (id: string, to: number) => {
    const cur = layoutRef.current
    if (!cur) return
    const next = moveBlock(cur.nodes, id, to)
    if (!next) return // 落回原位：不是一次改动
    commitEdit(next)
  }

  /** 选中集正好是某个组合的全部成员时，那是哪个组合（右栏按"组合"显示）。 */
  const selectedGroup = groupOfSelection(layout?.nodes ?? [], selection)
  return {
    groupSelection,
    ungroupSelection,
    regroupSelection,
    startRename,
    confirmRename,
    menuEntries,
    handleMenuPick,
    moveLayerBlock,
    selectedGroup,
  }
}
