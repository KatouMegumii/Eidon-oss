import { FilePen } from 'lucide-react'
import type { ReactNode } from 'react'
import { useWindowDragHandler } from '../../lib/useWindowDrag'
import { CanvasTopbar } from './CanvasTopbar'
import { canvasTopbarNodes } from './canvasTopbarNodes'
import type { useCanvasEditor } from './useCanvasEditor'

/**
 * 页面编辑器**自家的栏头**（「侧栏 | 对话 | 编辑器 | 产物」四栏那一屏，用户 2026-11-06）。
 *
 * 与路由模式是同一份节点（`canvasTopbarNodes`）：左边是类型图标 + 页面名 chip，
 * 右边是预览 / 导出 / 保存 / 删除。区别只有一处 —— 它**不注入**外壳顶栏，而是直接
 * 摆在这一栏顶上；那一屏里外壳顶栏整条不画（见 `WorkspaceShell` 的 `WorkspaceTopbar`）。
 *
 * 高度 / 底色 / 那条底线全继承 `.ws-topbar`（与产物栏、对话栏头同一个 48px 基线）。
 */
export function CanvasInlineTopbar({
  editor,
  trailing,
}: {
  editor: ReturnType<typeof useCanvasEditor>
  /** 栏头最右端的附加动作（四栏里是"显示产物栏"）。 */
  trailing?: ReactNode
}) {
  const onDrag = useWindowDragHandler()
  const { context, actions } = canvasTopbarNodes({
    preview: editor.preview,
    setPreview: editor.setPreview,
    clearSelection: () => editor.setSelection([]),
    saveError: editor.saveError,
    dirty: editor.dirty,
    saveNow: () => void editor.saveNow(),
    page: editor.page ?? null,
    renaming: editor.renaming,
    setRenaming: editor.setRenaming,
    setConfirmingRename: editor.setConfirmingRename,
  })

  return (
    <header className="ws-topbar ws-split-head" onMouseDown={onDrag}>
      {/* 编辑器这一栏的类型图标（用户 2026-11-06 指定 `file-pen`）。 */}
      <FilePen size={15} className="ws-split-head__icon" aria-hidden="true" />
      {context}
      <div className="ws-topbar__drag" onMouseDown={onDrag} />
      <div className="ws-topbar__actions">{actions}</div>
      {trailing}
    </header>
  )
}

/**
 * 页面编辑器的顶栏归谁（一处判断，页面只管接线）：
 * `shell` = 注入外壳顶栏（整屏画布那条路由，默认）；`inline` = 画在这一栏顶上（四栏那一屏）。
 */
export function CanvasPageChrome({
  editor,
  chrome,
  trailing,
}: {
  editor: ReturnType<typeof useCanvasEditor>
  chrome?: 'shell' | 'inline'
  trailing?: ReactNode
}) {
  if (chrome === 'inline') return <CanvasInlineTopbar editor={editor} trailing={trailing} />
  return (
    <CanvasTopbar
      preview={editor.preview}
      setPreview={editor.setPreview}
      clearSelection={() => editor.setSelection([])}
      saveError={editor.saveError}
      dirty={editor.dirty}
      saveNow={() => void editor.saveNow()}
      page={editor.page ?? null}
      renaming={editor.renaming}
      setRenaming={editor.setRenaming}
      setConfirmingRename={editor.setConfirmingRename}
    />
  )
}
