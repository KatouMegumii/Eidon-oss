import { useState } from 'react'
import { ProjectUnlinkDialog } from './ProjectUnlinkDialog'
import type { DatasetSummary } from '../../lib/datasetApi'

/**
 * 「取消引用」的完整流程（2026-10-22，判据 7：页面只接线）。
 *
 * 忙态与错误都只属于这个弹窗，所以留在它自己身上（页面不再为此持有两份状态）。
 * 失败时错误留在弹窗里，不弹 toast —— 用户要看着那句话决定重试还是取消。
 */
export function ProjectUnlinkFlow({
  dataset,
  projectId,
  removeLink,
  onClose,
}: {
  /** null = 没有待确认的数据集。 */
  dataset: DatasetSummary | null
  projectId: string
  /** 返回什么都行（store 里是 `Promise<boolean>`），这里只关心成败。 */
  removeLink: (projectId: string, datasetId: string) => Promise<unknown>
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!dataset) return null

  return (
    <ProjectUnlinkDialog
      dataset={dataset}
      busy={busy}
      error={error}
      onCancel={() => {
        setError(null)
        onClose()
      }}
      onConfirm={() => {
        setBusy(true)
        setError(null)
        void removeLink(projectId, dataset.id)
          .then(() => onClose())
          .catch((err) => {
            setError(err instanceof Error ? err.message : '移除引用失败')
          })
          .finally(() => setBusy(false))
      }}
    />
  )
}
