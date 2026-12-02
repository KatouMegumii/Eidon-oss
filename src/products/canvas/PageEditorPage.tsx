import { CanvasPageChrome } from './CanvasInlineTopbar'
import { CanvasWorkbench } from './CanvasWorkbench'
import { CanvasDialogs } from './CanvasDialogs'
import { useCanvasEditor } from './useCanvasEditor'
import { useEffect, type ReactNode } from 'react'
import { setCanvasPageOpen } from '../../lib/artifactsNav'
/** 工作台样式：**只在这里引入一次**（路由级加载，首屏不背这 60KB）。 */
import './dashboardBuilder.css'

/**
 * 页面编辑器（`/project/:projectId/pages/:pageId`）—— 工作台。
 *
 * **这一层只接线**：状态、取数、撤销、手势、参考线、剪贴板、快捷键全在 `useCanvasEditor`；
 * 三块渲染分别在 `CanvasTopbar`（顶栏注入）、`CanvasWorkbench`（三条横带 + 画布）、
 * `CanvasDialogs`（四个确认弹窗）。
 *
 * 视觉以最初的设计稿为准，样式表在
 * `products/canvas/dashboardBuilder.css`（整份限定在 `.dash` 下，只随本路由加载）。
 */
/** `chrome`：顶栏归谁 —— `shell` 注入外壳顶栏（默认）；`inline` 画在自家栏头里（四栏那一屏）。 */
export interface PageEditorPageProps {
  chrome?: 'shell' | 'inline'
  /** `inline` 时栏头最右端的附加动作（四栏里是"显示产物栏"）。 */
  headerTrailing?: ReactNode
  /** 这一页**正显示着**没有：四栏里对话展开成整屏时编辑区只是让位，不算打开（用户 2026-11-09）。 */
  active?: boolean
}

export default function PageEditorPage({
  chrome = 'shell',
  headerTrailing,
  active = true,
}: PageEditorPageProps) {
  const editor = useCanvasEditor()
  /* 页面显示着 = 右侧「产物」栏多一条 `产物 / 图层 / 组件` 导航（用户 2026-11-09）。 */
  useEffect(() => {
    setCanvasPageOpen(active)
    return () => setCanvasPageOpen(false)
  }, [active])
  const {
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
    distribute,
    dragGuide,
    dragNodes,
    duplicateSelection,
    endEdit,
    equalSize,
    fitNonce,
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
    reloadFromDisk,
    removeSelection,
    renameDraft,
    renamingNode,
    requestZoom,
    scale,
    selectedGroup,
    selectedGuide,
    selection,
    setAlignTarget,
    setBox,
    setConfirmingRemove,
    setConfirmingRename,
    setInspectorTab,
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
    groupSelection,
    ungroupSelection,
    zoomMode,
  } = editor

  return (
    <>
      <CanvasPageChrome editor={editor} chrome={chrome} trailing={headerTrailing} />

      <CanvasWorkbench
        projectId={projectId ?? ''}
        layout={layout}
        node={node}
        selection={selection}
        setSelection={setSelection}
        preview={preview}
        tool={tool}
        setTool={setTool}
        zoomMode={zoomMode}
        scale={scale}
        requestZoom={requestZoom}
        setScale={setScale}
        fitNonce={fitNonce}
        imageUrls={imageUrls}
        guides={guides}
        selectedGuide={selectedGuide}
        setSelectedGuide={setSelectedGuide}
        aiPreview={aiPreview}
        inspectorTab={inspectorTab}
        setInspectorTab={setInspectorTab}
        alignTarget={alignTarget}
        setAlignTarget={setAlignTarget}
        menu={menu}
        menuEntries={menuEntries}
        closeMenu={closeMenu}
        openContextMenu={openContextMenu}
        handleMenuPick={handleMenuPick}
        missing={missing}
        loadError={loadError}
        listError={listError}
        canUndo={canUndo}
        canRedo={canRedo}
        undo={undo}
        redo={redo}
        addNode={addNode}
        duplicateSelection={duplicateSelection}
        moveLayerBlock={moveLayerBlock}
        toggleNodeFlag={toggleNodeFlag}
        align={align}
        distribute={distribute}
        equalSize={equalSize}
        patchPage={patchPage}
        setBox={setBox}
        setConfirmingRemove={setConfirmingRemove}
        startRename={startRename}
        selectedGroup={selectedGroup}
        group={groupSelection}
        ungroup={ungroupSelection}
        importImage={() => void importImage()}
        dragGuide={dragGuide}
        dragNodes={dragNodes}
        layoutRef={layoutRef}
        commitEdit={commitEdit}
        liveEdit={liveEdit}
        endEdit={endEdit}
      />

      {/* 改名的二次确认 —— 与数据集同一套 */}
      <CanvasDialogs
        page={page ?? null}
        node={node}
        selectionCount={selection.length}
        confirmingRename={confirmingRename}
        setConfirmingRename={setConfirmingRename}
        setRenaming={setRenaming}
        handleRenameConfirm={() => void handleRenameConfirm()}
        confirmingRemove={confirmingRemove}
        setConfirmingRemove={setConfirmingRemove}
        removeSelection={removeSelection}
        conflict={conflict}
        dismissConflict={editor.dismissConflict}
        reloadFromDisk={reloadFromDisk}
        overwriteFromMemory={editor.overwriteFromMemory}
        renamingNode={renamingNode}
        setRenamingNode={setRenamingNode}
        renameDraft={renameDraft}
        setRenameDraft={setRenameDraft}
        confirmRename={confirmRename}
      />
    </>
  )
}
