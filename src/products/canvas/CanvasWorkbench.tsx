import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { useRouteEnterAnim } from '../../lib/anim'
import { isViewTransitionRunning } from '../../lib/viewTransition'
import { SHELL_PANE_ANIM } from '../../lib/shellMotion'
import { CanvasContextMenu } from './CanvasContextMenu'
import type { CanvasMenuEntry } from './CanvasContextMenu'
import { DashInspector } from './DashInspector'
import { DashLeftPanel } from './DashLeftPanel'
import { DashStatusBar } from './DashStatusBar'
import { CanvasArtifactsPanels } from './CanvasArtifactsPanels'
import { setCanvasPreview } from '../../lib/canvasPreview'
import { setArtifactsTab, tabAfterSelection } from '../../lib/artifactsNav'
import { DashToolbar } from './DashToolbar'
import { PageCanvas } from './PageCanvas'
import { canvasProduct } from './manifest'
import type { CanvasChange } from '../../contracts/canvas'
import type {
  DividerDir,
  ChartMark,
  NodeKind,
  PageLayout,
  PageNode,
  PageSettings,
} from '../../lib/pageLayoutApi'
import type { AlignAction } from '../../lib/pageEditor/canvas'
import type { UserGuide } from '../../lib/pageEditor/userGuides'

/** 右键菜单的落点：视口坐标（定位面板）+ 画布坐标（"在点到的位置加参考线"）。 */
export type MenuAt = {
  x: number
  y: number
  canvasX: number
  canvasY: number
  nodeId: string | null
  guideId: string | null
}

/**
 * 工作台主体（2026-10-22，判据 7：渲染进子组件）。
 *
 * 三条横带（工具栏 46 / 三栏 / 状态栏 28）与画布舞台。它**只管画**：
 * 所有状态与动作都由页面经 `useCanvas*` 那几个 hook 备好后传进来 ——
 * 这样页面的长度就只剩"接线"，而这一层的长度由设计稿的格子决定。
 */
export type CanvasWorkbenchProps = {
  projectId: string
  layout: PageLayout | null
  node: PageNode | null
  selection: string[]
  setSelection: Dispatch<SetStateAction<string[]>>
  preview: boolean
  tool: 'select' | 'hand'
  setTool: (t: 'select' | 'hand') => void
  zoomMode: number | 'fit'
  scale: number
  requestZoom: (mode: number | 'fit') => void
  setScale: (s: number) => void
  fitNonce: number
  imageUrls: Record<string, string>
  guides: UserGuide[]
  selectedGuide: string | null
  setSelectedGuide: (id: string | null) => void
  aiPreview: CanvasChange[] | null
  inspectorTab: 'data' | 'style' | 'interaction'
  setInspectorTab: (t: 'data' | 'style' | 'interaction') => void
  alignTarget: 'selection' | 'canvas'
  setAlignTarget: (t: 'selection' | 'canvas') => void
  menu: MenuAt | null
  menuEntries: CanvasMenuEntry[]
  closeMenu: () => void
  openContextMenu: (at: MenuAt) => void
  handleMenuPick: (id: string, value?: string) => void
  missing: boolean
  loadError: string | null
  listError: string | null
  canUndo: boolean
  canRedo: boolean
  undo: () => void
  redo: () => void
  addNode: (kind: NodeKind, dir?: DividerDir, mark?: ChartMark) => void
  duplicateSelection: () => void
  moveLayerBlock: (id: string, to: number) => void
  toggleNodeFlag: (id: string, flag: 'locked' | 'hidden') => void
  align: (action: AlignAction) => void
  distribute: (axis: 'h' | 'v') => void
  equalSize: (axis: 'w' | 'h') => void
  patchPage: (patch: Partial<PageSettings>, commit: boolean) => void
  setBox: (box: { x: number; y: number; w: number; h: number }, commit: boolean) => void
  setConfirmingRemove: (on: boolean) => void
  startRename: (id: string) => void
  selectedGroup: string | null
  /** 组合（多选时标题行那枚 `grid-2x2`）。 */
  group: () => void
  /** 解除组合（组合面板标题行那枚 `grid-2x2-x`）。 */
  ungroup: () => void
  importImage: () => void
  dragGuide: (id: string, pos: number, phase: 'move' | 'end') => void
  dragNodes: (next: PageNode[], phase: 'move' | 'end') => void
  layoutRef: { current: PageLayout | null }
  commitEdit: (nodes: PageNode[], settings?: Partial<PageSettings>) => void
  liveEdit: (key: string, next: PageNode[], settings?: Partial<PageSettings>) => void
  endEdit: () => void
}

export function CanvasWorkbench(p: CanvasWorkbenchProps) {
  /**
   * 预览要**占满右侧整个视区**（用户 2026-11-09）：四栏里的对话竖栏与右侧「产物」栏都得让位。
   * 那两块挂在外壳里，所以状态往外发（`lib/canvasPreview`），离开编辑器时**复位** ——
   * 否则预览着切走、下次回来别人还让着位。
   */
  useEffect(() => {
    setCanvasPreview(p.preview)
    return () => setCanvasPreview(false)
  }, [p.preview])

  const {
    projectId,
    layout,
    node,
    selection,
    setSelection,
    preview,
    tool,
    setTool,
    zoomMode,
    scale,
    requestZoom,
    setScale,
    fitNonce,
    imageUrls,
    guides,
    selectedGuide,
    setSelectedGuide,
    aiPreview,
    inspectorTab,
    setInspectorTab,
    alignTarget,
    setAlignTarget,
    menu,
    menuEntries,
    closeMenu,
    openContextMenu,
    handleMenuPick,
    missing,
    loadError,
    listError,
    canUndo,
    canRedo,
    undo,
    redo,
    addNode,
    duplicateSelection,
    moveLayerBlock,
    toggleNodeFlag,
    align,
    distribute,
    equalSize,
    patchPage,
    setBox,
    setConfirmingRemove,
    startRename,
    selectedGroup,
    group,
    ungroup,
    importImage,
    dragGuide,
    dragNodes,
    commitEdit,
    layoutRef,
    liveEdit,
    endEdit,
  } = p
  /** 右键菜单挂在这一层（见下面那段注释） */
  const rootRef = useRef<HTMLDivElement | null>(null)
  /**
   * 选中从哪来（用户 2026-11-09："如果我在编辑器里选中了组件，自动切组件栏"）。
   * 只认**画布上的点选**；在图层树里点行不抢页签 —— 否则「图层」那一栏点一下就跳走，没法用。
   */
  /**
   * 舞台**就绪即淡入**（用户 2026-11-10："动画是不是要考虑到，有个加载的过程，也要考虑加上
   * 过渡动画？"）。`layout` 是异步取回来的：没到位之前 `{layout && <PageCanvas/>}` 那块是空的，
   * 到了之后整颗画布是"啪"一下出现的。这里让舞台那一层在**页面 id 就绪**时淡入 160ms
   * （与全仓浮层同一条缓动），于是"加载 → 出现"有过渡；换页也是同一条。
   */
  const stageEnter = useRouteEnterAnim<HTMLDivElement>([layout?.page.id ?? null], {
    duration: 160,
    /* 换页已经被 View Transition 的交叉淡入接管（`lib/viewTransition`）时让位 ——
       再叠一层 0 → 1 就是从空白里淡出来，反而更像闪。 */
    enabled: !isViewTransitionRunning(),
  })
  const selectSource = useRef<'stage' | 'layers'>('stage')
  const selectFromStage = useCallback(
    (ids: string[]) => {
      selectSource.current = 'stage'
      setSelection(ids)
    },
    [setSelection],
  )
  const selectFromLayers = useCallback(
    (ids: string[]) => {
      selectSource.current = 'layers'
      setSelection(ids)
    },
    [setSelection],
  )
  useEffect(() => {
    const next = tabAfterSelection(selectSource.current, selection.length)
    if (next !== null) setArtifactsTab(next)
  }, [selection])

  /**
   * 组合的展开 / 收起状态**提到这一层**：右侧「产物」栏的「图层」页签与页面自己那一份
   * 必须共用同一份状态（将来若再加落点，也不会有两份 state）。
   * "全部展开 / 收起"由 `DashLeftPanel` 自己从这份状态派发
   * （用户 2026-11-09：右侧那一份跟着左侧栏「项目」那一行走，长在面板自己那一行里）。
   */
  const [collapsedLayers, setCollapsedLayers] = useState<Set<string>>(() => new Set())

  /**
   * 图层面板：**只有一份**，画在右侧「产物」栏的「图层」页签里（用户 2026-11-09）。
   * 编辑器自己那条左栏那一份已去掉 —— 两处显示同一棵树就是两棵树，
   * 用户 2026-11-09 点名："把图一这个去掉"。
   */
  const layersPanel = (
    <DashLeftPanel
      nodes={layout?.nodes ?? []}
      selection={selection}
      onSelect={selectFromLayers}
      onReorderLayer={moveLayerBlock}
      onToggleLock={(id) => toggleNodeFlag(id, 'locked')}
      onToggleHidden={(id) => toggleNodeFlag(id, 'hidden')}
      collapsed={collapsedLayers}
      onCollapsedChange={setCollapsedLayers}
    />
  )

  /**
   * 组件设置面板：**只有一份**，画在右侧「产物」栏的「组件」页签里
   * （用户 2026-11-09："这个也可以去掉了" —— 画布自己那条右栏删掉，与左栏同一个理由）。
   */
  const componentPanel = layout ? (
    <DashInspector
      projectId={projectId ?? ''}
      page={layout.page}
      node={node}
      nodes={layout?.nodes ?? []}
      selection={selection}
      onSelectNodes={selectFromLayers}
      onToggleLock={(id) => toggleNodeFlag(id, 'locked')}
      onToggleHidden={(id) => toggleNodeFlag(id, 'hidden')}
      collapsedLayers={collapsedLayers}
      onCollapsedLayersChange={setCollapsedLayers}
      onReorderLayer={moveLayerBlock}
      onGroup={group}
      onUngroup={ungroup}
      tab={inspectorTab}
      onTab={setInspectorTab}
      alignTarget={alignTarget}
      onAlignTarget={setAlignTarget}
      onAlign={align}
      onDistribute={distribute}
      onEqualSize={equalSize}
      onPageSettings={patchPage}
      onNodeFill={(fill, commit) => {
        const cur = layoutRef.current
        if (!cur || !node) return
        commitEdit(cur.nodes.map((n) => (n.id === node.id ? { ...n, fill } : n)))
        if (commit) endEdit()
      }}
      onNodeProps={(patch, commit) => {
        if (!node) return
        const next = layout.nodes.map((n) =>
          n.id === node.id ? { ...n, props: { ...n.props, ...patch } } : n,
        )
        liveEdit(`props:${node.id}`, next)
        if (commit) endEdit()
      }}
      onNodeBox={setBox}
      onRemove={() => setConfirmingRemove(true)}
      onRename={() => node && startRename(node.id)}
      group={
        selectedGroup ? ((layout?.nodes ?? []).find((n) => n.id === selectedGroup) ?? null) : null
      }
      onImportImage={() => void importImage()}
    />
  ) : null

  return (
    <div
      ref={rootRef}
      className={`dash dash-page${preview ? ' preview-mode' : ''}`}
      /* 外壳那几趟展开 / 收起的总开关（`lib/shellMotion`）：关着时不画预览那套轨道过渡。 */
      data-pane-anim={SHELL_PANE_ANIM ? 'true' : undefined}
      data-product={canvasProduct.dataProduct}
    >
      <DashToolbar
        projectId={projectId ?? ''}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={undo}
        onRedo={redo}
        tool={tool}
        onTool={setTool}
        onAdd={addNode}
        hasSelection={selection.length > 0}
        onDuplicate={duplicateSelection}
        page={layout?.page}
        onPageSettings={patchPage}
      />

      <div className="dash-page__body">
        {/* 左栏那块图层**不在这里**了（用户 2026-11-09："把图一这个去掉"）：
            同一棵树只在右侧「产物」栏的「图层」页签里画一次，由下面 `CanvasArtifactsPanels`
            portal 过去。于是三栏变成"画布 | 右栏设置"，中间那块画布真的宽出来了。 */}
        <div className="stage" ref={stageEnter}>
          {/* 画布上沿那条 meta（自由画布 1920×1080 · N 个组件）**整条去掉**了
                （用户 2026-10-13："右上角的这个不要了"）—— 布局固定是自由画布、尺寸在工具栏的
                「画布尺寸」下拉上，这里两处都是重复的。注意视口同时改成从 0 起（原来给它留了 35px）。 */}
          {loadError && !missing && <div className="dash-notice">{loadError}</div>}
          {missing && <div className="dash-notice">这个页面不存在</div>}
          {listError && <div className="dash-notice">{listError}</div>}
          {layout && (
            <PageCanvas
              layout={layout}
              selection={selection}
              imageUrls={imageUrls}
              zoomMode={zoomMode}
              onScale={setScale}
              onZoom={requestZoom}
              recenterToken={fitNonce}
              tool={tool}
              preview={preview}
              onSelect={selectFromStage}
              onNodes={dragNodes}
              onOpenData={() => setInspectorTab('data')}
              guides={guides}
              selectedGuide={selectedGuide}
              onGuideSelect={setSelectedGuide}
              onGuideMove={dragGuide}
              onContextMenu={openContextMenu}
              onViewportChange={closeMenu}
              aiPreview={aiPreview}
            />
          )}
        </div>

        {/* 右栏（组件设置）也搬进产物栏了（用户 2026-11-09："这个也可以去掉了"）：
            画布这条横带上于是**一条缝都不剩** —— 舞台自己占满。 */}
      </div>

      {/* 右键菜单 portal 回工作台**顶层**（`.dash-page`；不出 `.dash`：样式表整份限定在它之下）。
            **不是** `.stage` 里：`.stage` 是中间三栏之一，夹在它里面会被那一层的层叠关系关住
            （用户 2026-10-13："右键菜单的层级太低了"）。定位层是 fixed，不参与布局；
            `.dash .canvas-menu-layer` 的 z-index 在所有工作台 chrome（工具栏 24 / 状态栏 25 /
            缩略图 20 / 用户参考线）之上、模态与 toast 之下。 */}
      {layout && menu && !preview && (
        <CanvasContextMenu
          x={menu.x}
          y={menu.y}
          label={selection.length > 0 ? '组件菜单' : '画布菜单'}
          entries={menuEntries}
          onPick={handleMenuPick}
          onClose={closeMenu}
          container={rootRef}
        />
      )}

      <DashStatusBar preview={preview} zoomMode={zoomMode} scale={scale} onZoom={requestZoom} />

      {/* 右侧「产物」栏的 图层 / 组件 两块：同一份面板 portal 过去（用户 2026-11-09）。 */}
      <CanvasArtifactsPanels layers={layersPanel} component={componentPanel} />
    </div>
  )
}
