import type { Dispatch, RefObject, SetStateAction } from 'react'
import { pageLayoutApi, type PageLayout } from '../../lib/pageLayoutApi'
import { normalizeGroups } from '../../lib/pageEditor/groups'

/**
 * 页面文件冲突的两条出路（P2）。
 *
 * 自动保存撞上 `CONFLICT` 之后由画布弹窗调这两个动作，二选一：
 * - `reloadFromDisk`：以磁盘为准，丢掉当前画布的未保存改动；
 * - `overwriteFromMemory`：把当前画布强制写回（`base_revision: null`）。
 *
 * 单独一个 hook 的原因很实际：`useCanvasEditor` 有行数棘轮（只许变小），
 * 冲突处理是自成一体的副作用，不该把它顶过上限。
 */
export function useCanvasConflict({
  pageId,
  layoutRef,
  setLayout,
  setDirty,
  setSaveError,
  notify,
}: {
  pageId: string | undefined
  layoutRef: RefObject<PageLayout | null>
  setLayout: Dispatch<SetStateAction<PageLayout | null>>
  setDirty: (dirty: boolean) => void
  setSaveError: (error: string | null) => void
  notify: (kind: 'success' | 'error', title: string, detail?: string) => void
}) {
  const reloadFromDisk = async () => {
    if (!pageId) return
    try {
      const fresh = await pageLayoutApi.get(pageId)
      setLayout({ ...fresh, nodes: normalizeGroups(fresh.nodes) })
      setDirty(false)
      setSaveError(null)
      notify('success', '已重新加载磁盘上的版本')
    } catch (err) {
      notify('error', '重新加载失败', err instanceof Error ? err.message : undefined)
    }
  }

  const overwriteFromMemory = async () => {
    const current = layoutRef.current
    if (!pageId || !current) return
    try {
      await pageLayoutApi.save(pageId, current.page, current.nodes, { force: true })
      setDirty(false)
      setSaveError(null)
      notify('success', '已用当前画布覆盖磁盘版本')
    } catch (err) {
      notify('error', '覆盖失败', err instanceof Error ? err.message : undefined)
    }
  }

  return { reloadFromDisk, overwriteFromMemory }
}
