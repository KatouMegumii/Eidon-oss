import type { Dispatch, SetStateAction } from 'react'
import {
  pageLayoutApi,
  type PageLayout,
  type PageNode,
  type PageSettings,
} from '../../lib/pageLayoutApi'
import { useWorkspaceNavActions } from '../../hooks/useWorkspaceNav'

/**
 * 页级动作（2026-10-22，判据 7）：导入图片、改页名。
 *
 * 两个都碰页面以外的世界（文件对话框 / store），所以跟"画布内编辑"分开住；
 * 但改名的 `setLayout` 与导入图片的 `commitEdit` 仍走同一条编辑通路（可撤销、会被保存）。
 *
 * **删页面不在这里了**（用户 2026-11-09：顶栏那枚删除键去掉，搬进「产物」行的 ⋯ 菜单）——
 * 那一行属于外壳，删完还要把开着的编辑器带走，所以整条链路跟着落在 `ArtifactsPane`。
 */
export function useCanvasPageActions({
  pageId,
  layoutRef,
  page,
  node,
  setLayout,
  setImageUrls,
  commitEdit,
  notify,
  confirmingRename,
  setConfirmingRename,
  setRenaming,
}: {
  pageId: string | undefined
  layoutRef: { current: PageLayout | null }
  page: { id: string; name: string } | null
  node: PageNode | null
  setLayout: Dispatch<SetStateAction<PageLayout | null>>
  setImageUrls: Dispatch<SetStateAction<Record<string, string>>>
  commitEdit: (nodes: PageNode[], settings?: Partial<PageSettings>) => void
  notify: (kind: 'success' | 'error', title: string, detail?: string) => void
  confirmingRename: string | null
  setConfirmingRename: (v: string | null) => void
  setRenaming: (v: boolean) => void
}) {
  const { renamePage } = useWorkspaceNavActions()

  const importImage = async () => {
    const cur = layoutRef.current
    if (!pageId || !cur || !node || node.kind !== 'image') return
    try {
      const imported = await pageLayoutApi.importImage(pageId)
      if (!imported) return // 用户取消：既不是错误，也没改任何东西
      setImageUrls((prev) => ({ ...prev, [imported.path]: imported.data_url }))
      commitEdit(
        cur.nodes.map((n) =>
          n.id === node.id ? { ...n, props: { ...n.props, src: imported.path } } : n,
        ),
      )
    } catch (err) {
      notify('error', '导入图片失败', err instanceof Error ? err.message : undefined)
    }
  }

  async function handleRenameConfirm() {
    if (!page || confirmingRename == null) return
    const newName = confirmingRename.trim()
    if (!newName || newName === page.name) {
      setConfirmingRename(null)
      setRenaming(false)
      return
    }
    try {
      await renamePage(page.id, newName)
      setLayout((cur) => (cur ? { page: { ...cur.page, name: newName }, nodes: cur.nodes } : cur))
      setConfirmingRename(null)
      setRenaming(false)
    } catch (err) {
      notify('error', '重命名失败', err instanceof Error ? err.message : '操作失败')
      setConfirmingRename(null)
    }
  }

  return { importImage, handleRenameConfirm }
}
