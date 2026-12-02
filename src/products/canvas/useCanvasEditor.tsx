import { useCallback } from 'react'
import { useParams } from 'react-router-dom'
import { useCanvasEditorState, type MenuAt } from './useCanvasEditorState'
import { usePageTransientReset } from './usePageTransientReset'
import { useCanvasKeyboard } from './useCanvasKeyboard'

import { useCanvasGroups } from './useCanvasGroups'
import { useCanvasNodeActions } from './useCanvasNodeActions'
import { useCanvasEditingEngine } from './useCanvasEditingEngine'
import { useCanvasGuides } from './useCanvasGuides'
import { useCanvasClipboard } from './useCanvasClipboard'
import { useCanvasPageActions } from './useCanvasPageActions'
import { useCanvasPersistence } from './useCanvasPersistence'
import { usePageBridge } from './usePageBridge'
import { useCanvasDerived } from './useCanvasDerived'

// 工作台样式只在这条路由上加载（原来挂在 styles/index.css：全站首屏白背 118KB）
import { useToast } from '../../components/notifications/useToast'

import { useProjectPages } from '../../hooks/useWorkspaceNav'

/**
 * PageEditorPage — 页面编辑器（画布）。
 *
 * **位置**：跟数据集详情页（数据预览）一样在 `AppShell` 里——侧边栏一直在，顶栏是那一条
 * 共用的（context = 项目名 / 页面名，actions = 这一页自己的动作），正文是全宽的一列。
 *
 * **三栏贴边 + 1px 分割条**（用户 2026-09-23：「左右的栏你别用圆角了，直接分割？」）：
 * 左栏（组件库）│ 画布 │ 右栏（属性，跟着选中走）。两条分割条是**固定的 1px 缝**（共享
 * `.splitbar` 原语），两侧栏宽度是设计稿那两档写死的值 —— 用户 2026-10-13 看过之后说
 * "这俩侧边栏，不要做成可拖动的了吧，感觉没必要"，于是拖宽那一套整体撤掉了。
 *
 * **画布是槽位网格**（P6 第三刀，用户 2026-09-23 定案）：组件落在"哪几列 × 哪几行"的槽位上，
 * 拖动就是落槽、松手让位 + 向上贴紧；没有缩放/平移/图层/参考线/像素坐标（那些是 Photoshop 词汇）。
 * 页面宽度 = 容器宽度、高度 = 内容高度。几何与紧凑逻辑都在 `lib/pageEditor/grid.ts`（纯函数、有测试）。
 *
 * **保存**：改动先落本地 state → 节流 800ms **整页**写回（后端一个事务替换这一页的节点）；
 * 有未保存改动时保存那枚带一个小点，失败如实报错（顶栏 tooltip 里给原因），不假装已保存。
 * 离开页面时若还在节流窗口里，立刻补存一次。
 */
/** 右键菜单那一份：视口坐标定位面板，画布坐标用来"在点到的位置加参考线"。
 *  `guideId` = 右键命中的参考线（「删除」只删它这一条）。 */
/**
 * 页面编辑器的**全部编排**（2026-10-22，判据 7 的最后一刀）。
 *
 * 这里是"把 6 个 hook 与 20 个界面状态接成一台编辑器"的地方：
 *
 * ```
 * useCanvasAutosave       节流保存 / 离开补存 / ⌘S
 * useCanvasEditingEngine  撤销栈 / 手势 / commitEdit / liveEdit / 读页
 * useCanvasGuides         参考线动作
 * useCanvasClipboard      剪切复制粘贴 / 图层顺序
 * useCanvasNodeActions    加删改 / 对齐分布 / 拖动
 * useCanvasPageActions    导入图片 / 改页名 / 删页面
 * useCanvasKeyboard       快捷键
 * ```
 *
 * 之所以收成**一个**：这六者有严格先后依赖（引擎提供 `commitEdit`，其余都要用），
 * 散在页面里时"谁能用谁"只能靠代码顺序保证，读的人得从头捋。收进来之后顺序在这里写死一次。
 *
 * 它**不含业务判断** —— 规则都在各自的 hook 与 `lib/pageEditor/*` 里。
 */
export function useCanvasEditor() {
  const { projectId, pageId } = useParams<{ projectId: string; pageId: string }>()
  const { pages, error: listError } = useProjectPages(projectId)
  const { notify } = useToast()
  const state = useCanvasEditorState()
  /* 换页不再重挂路由子树：上一页的选区 / 菜单 / 弹窗 / 预览由这个 hook 收掉。 */
  usePageTransientReset(state)
  const {
    aiPreview,
    alignTarget,
    clipboard,
    confirmingRemove,
    confirmingRename,
    dirty,
    dirtyRef,
    fitNonce,
    imageUrls,
    inspectorTab,
    layout,
    layoutRef,
    loadError,
    menu,
    preview,
    renameDraft,
    renaming,
    renamingNode,
    requestZoom,
    scale,
    selectedGuide,
    selection,
    selectionRef,
    setAiPreview,
    setAlignTarget,
    setClipboard,
    setConfirmingRemove,
    setConfirmingRename,
    setDirty,
    setImageUrls,
    setInspectorTab,
    setLayout,
    setLoadError,
    setMenu,
    setPreview,
    setRenameDraft,
    setRenaming,
    setRenamingNode,
    setScale,
    setSelectedGuide,
    setSelection,
    setTool,
    tool,
    zoomMode,
  } = state

  // ── 自动保存（节流 / 离开补存 / ⌘S）──
  const {
    saveError,
    setSaveError,
    saveNow,
    conflict,
    clearConflict,
    reloadFromDisk,
    overwriteFromMemory,
  } = useCanvasPersistence({
    pageId,
    layout,
    dirty,
    setDirty,
    layoutRef,
    dirtyRef,
    setLayout,
    notify,
  })

  // ── 编辑内核（撤销栈 / 手势 / 提交 / 读页）──
  const { commitEdit, liveEdit, endEdit, undo, redo, canUndo, canRedo } = useCanvasEditingEngine({
    pageId,
    layoutRef,
    setLayout,
    setDirty,
    setSaveError,
    setImageUrls,
    setLoadError,
    setSelection,
  })

  const { dragGuide, removeGuide, recolorGuide, addUserGuide } = useCanvasGuides({
    layoutRef,
    commitEdit,
    liveEdit,
    endEdit,
    menu: menu && 'canvasX' in menu ? { canvasX: menu.canvasX, canvasY: menu.canvasY } : null,
    setSelectedGuide,
  })

  const { copySelection, pasteClipboard, cutSelection, arrange } = useCanvasClipboard({
    layoutRef,
    selection,
    setSelection,
    clipboard,
    setClipboard,
    commitEdit,
    notify,
  })

  const page = layout?.page
  const { guides, node, missing } = useCanvasDerived({
    layout,
    selection,
    pageId,
    pages,
    loadError,
  })

  const { importImage, handleRenameConfirm } = useCanvasPageActions({
    pageId,
    layoutRef,
    page: page ?? null,
    node,
    setLayout,
    setImageUrls,
    commitEdit,
    notify,
    confirmingRename,
    setConfirmingRename,
    setRenaming,
  })

  /**
   * 两条改动入口（撤销栈的语义都在这里，别处不许自己压快照）：
   * - `commitEdit`：**离散**改动（加/删/层级/参考线/页面设置）——改之前压一次快照；
   * - `liveEdit`：**连续**改动（拖动、在输入框里打字）——一次"手势"只压一次（第一次改动时压），
   *   `endEdit()` 在手指松开 / 输入框失焦时收尾。
   *
   * 早先这里只有"commit 就压快照"，于是拖动结束时压的是**拖完那一刻**的状态：
   * 撤销一下等于没撤（状态没变化）。现在快照一定是"改动之前"的那一份。
   */

  usePageBridge({
    pageId,
    projectId,
    layoutRef,
    selectionRef,
    alignTarget,
    commitEdit,
    setPreview: setAiPreview,
    setSelection,
  })

  /**
   * 参考线的两条改动入口 —— 与组件那两条**同一个撤销栈、同样置脏**：
   * 参考线现在是页面内容（`page.userGuides`），跟组件一样由节流保存写回页面。
   * 组件那一半不动，只换 `settings` 里的一格。
   */
  /**
   * 参考线的改动**直接复用组件那条编辑通路**（`commitEdit` / `liveEdit`）——
   * 它们本来就支持 `settings` 参数，而参考线就存在 `page.userGuides` 里。
   * 早先这里有三个包装（write/commit/liveGuides）各自摸 `pushSnapshot` + `gestureRef`，
   * 等于把"一次手势只压一次快照"的规则抄了第二遍；现在只剩两个薄壳。
   */

  /** 画布拖参考线的每一帧；松手（`phase='end'`）收一次手势 */

  /** 删掉某一条参考线（右键菜单的「删除」；不再有"删全部"那条路） */

  /** 改一条参考线的颜色（页面数据改动：跟加 / 拖一样走撤销栈 + 保存） */

  // ── 动作 ──
  /** 工具栏「新增」：`dir` 只给分割线（纵向 / 横向两条是同一个 kind）。 */
  const {
    addNode,
    align,
    distribute,
    equalSize,
    removeSelection,
    setBox,
    patchPage,
    duplicateSelection,
    toggleNodeFlag,
    toggleLock,
    dragNodes,
  } = useCanvasNodeActions({
    layoutRef,
    selection,
    setSelection,
    commitEdit,
    alignTarget,
    notify,
    setConfirmingRemove,
    liveEdit,
    endEdit,
    setInspectorTab,
  })

  // ── 画布右键菜单：剪切 / 复制 / 粘贴 ─────────────────────────────────────
  // 这三条与 ⌘C / ⌘V / 删除**共用同一份实现**（别处不许再写一遍）。

  /** 剪切 = 复制 + 删除；锁定的组件跳过（跟删除那条同一个口径） */

  /** 置于顶层 / 底层 / 前移一层 / 后移一层（多选整组一起动，保持组内相对顺序） */

  // ── 画布右键菜单：用户参考线 ─────────────────────────────────────────────

  // ── 右键菜单：开合与派发 ────────────────────────────────────────────────

  const closeMenu = useCallback(() => setMenu(null), [setMenu])

  /**
   * 画布右键：命中组件就选中它（已在多选里就保留整集），空白就清空选中 —— 跟设计稿一致。
   * 参考线同理：右键命中的那条被选中；**空白右键不删任何东西**，只把选中清掉
   * （于是「删除」是灰的，也不会出现"空右键删全部"）。
   */
  const openContextMenu = useCallback(
    (at: MenuAt) => {
      setSelection((sel) => {
        if (!at.nodeId) return []
        return sel.includes(at.nodeId) ? sel : [at.nodeId]
      })
      setSelectedGuide(at.guideId)
      setMenu(at)
    },
    [setMenu, setSelectedGuide, setSelection],
  )

  const hasClipboard = clipboard.length > 0
  const allLocked =
    selection.length > 0 &&
    selection.every((id) => {
      const n = layout?.nodes.find((x) => x.id === id)
      return n?.locked === true
    })

  /**
   * 菜单条目 —— 与用户给的截图逐条对应。
   * **没实现的照样画出来，但是灰的**（仓库规则：未实现的控件看起来就是不可用），
   * 实现情况见下面的 `handleMenuPick`。
   */
  const {
    groupSelection,
    ungroupSelection,
    regroupSelection,
    startRename,
    confirmRename,
    menuEntries,
    handleMenuPick,
    moveLayerBlock,
    selectedGroup,
  } = useCanvasGroups({
    layoutRef,
    layout,
    selection,
    setSelection,
    commitEdit,
    menu: menu?.guideId ? { guideId: menu.guideId } : menu ? {} : null,
    guides,
    allLocked,
    hasClipboard,
    renamingNode,
    setRenamingNode,
    renameDraft,
    setRenameDraft,
    actions: {
      closeMenu: () => setMenu(null),
      cutSelection,
      copySelection,
      pasteClipboard,
      toggleLock,
      arrange,
      addUserGuide,
      recolorGuide,
      removeGuide,
    },
  })

  // ── 键盘：方向键 / Delete / ⌘D / ⌘C·⌘V / ⌘A / ⌘Z / ⌘S / V·H / Esc（输入框里不抢键）──
  useCanvasKeyboard({
    layoutRef,
    selection,
    clipboardLength: clipboard.length,
    preview,
    setSelection,
    setTool,
    setPreview,
    notify,
    saveNow,
    undo,
    redo,
    commitEdit,
    duplicateSelection,
    copySelection,
    pasteClipboard,
    groupSelection,
    ungroupSelection,
    regroupSelection,
  })

  return {
    addNode,
    aiPreview,
    align,
    alignTarget,
    canRedo,
    canUndo,
    closeMenu,
    commitEdit,
    confirmRename,
    confirmingRemove,
    confirmingRename,
    conflict,
    dirty,
    dismissConflict: clearConflict,
    distribute,
    dragGuide,
    dragNodes,
    duplicateSelection,
    endEdit,
    equalSize,
    fitNonce,
    groupSelection,
    guides,
    handleMenuPick,
    handleRenameConfirm,
    imageUrls,
    importImage,
    inspectorTab,
    layout,
    layoutRef,
    listError,
    liveEdit,
    loadError,
    menu,
    menuEntries,
    missing,
    moveLayerBlock,
    node,
    openContextMenu,
    page,
    patchPage,
    preview,
    projectId,
    redo,
    removeSelection,
    renameDraft,
    renaming,
    renamingNode,
    overwriteFromMemory,
    reloadFromDisk,
    requestZoom,
    saveError,
    saveNow,
    scale,
    selectedGroup,
    selectedGuide,
    selection,
    setAlignTarget,
    setBox,
    setConfirmingRemove,
    setConfirmingRename,
    setInspectorTab,
    setPreview,
    setRenameDraft,
    setRenaming,
    setRenamingNode,
    setScale,
    setSelectedGuide,
    setSelection,
    setTool,
    startRename,
    toggleNodeFlag,
    tool,
    undo,
    ungroupSelection,
    zoomMode,
  }
}
