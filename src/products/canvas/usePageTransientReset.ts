import { useEffect } from 'react'
import { useParams } from 'react-router-dom'
import type { useCanvasEditorState } from './useCanvasEditorState'

type CanvasState = ReturnType<typeof useCanvasEditorState>

/**
 * 换页（只换 page id）时把**上一页的界面态**收掉（2026-11-16）。
 *
 * 路由子树现在按 `routeIdentity` 建 key，换页不再重挂（否则对话栏抖动、四栏入场动画重播）。
 * 代价是编辑器的 state 会跨页留着 —— 选区里是上一页的节点 id、右键菜单 / 改名卡 / 确认卡
 * 还开着、预览模式没退、剪贴板里是上一页的组件。这里只收**属于上一页**的那几格：
 * 缩放档 / 工具 / 对齐参考 / 面板页签是用户偏好，留着；`layout` 也不清 —— 新页读回来之前
 * 旧画面先留着（见 `useCanvasEditingEngine` 的交叉淡入）。
 */
export function usePageTransientReset(state: CanvasState): void {
  const { projectId, pageId } = useParams<{ projectId: string; pageId: string }>()
  const {
    setAiPreview,
    setClipboard,
    setConfirmingRemove,
    setConfirmingRename,
    setMenu,
    setPreview,
    setRenameDraft,
    setRenaming,
    setRenamingNode,
    setSelectedGuide,
    setSelection,
  } = state

  useEffect(() => {
    setSelection([])
    setSelectedGuide(null)
    setMenu(null)
    setRenaming(false)
    setConfirmingRename(null)
    setConfirmingRemove(false)
    setRenamingNode(null)
    setRenameDraft('')
    setPreview(false)
    setAiPreview(null)
    setClipboard([])
  }, [
    pageId,
    projectId,
    setAiPreview,
    setClipboard,
    setConfirmingRemove,
    setConfirmingRename,
    setMenu,
    setPreview,
    setRenameDraft,
    setRenaming,
    setRenamingNode,
    setSelectedGuide,
    setSelection,
  ])
}
