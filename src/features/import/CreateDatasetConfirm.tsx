import type { TablePreview } from '../../lib/fileIngestApi'
import { ImportConfirmDialog } from './ImportConfirmDialog'

/** 文件 / 粘贴向导的核对卡：把「名称 / 目标 / 来源 / 规模」摊开，避免最后一次手滑落错数据。 */
export function CreateDatasetConfirm({
  open,
  name,
  targetName,
  source,
  filePath,
  preview,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  open: boolean
  name: string
  /** 重新导入：目标数据集名；新建为 null。 */
  targetName: string | null
  source: 'file' | 'paste'
  filePath: string | null
  preview: TablePreview | null
  busy: boolean
  error: string | null
  onCancel: () => void
  onConfirm: () => void
}) {
  if (!open) return null
  return (
    <ImportConfirmDialog
      name={name}
      targetName={targetName}
      sources={[
        source === 'file'
          ? `本地文件${filePath ? ` · ${filePath.split('/').pop()}` : ''}`
          : '粘贴数据',
      ]}
      scale={
        preview
          ? `${preview.total_rows.toLocaleString()} 行 · ${preview.schema.length} 列`
          : '还没有预览规模'
      }
      busy={busy}
      error={error}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  )
}
