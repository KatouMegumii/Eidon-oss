import { AlertTriangle } from 'lucide-react'
import { qualityDetail, qualityLabel, type QualityNote } from '../../lib/quality'
import { Badge } from '../controls/Badge'

/**
 * 「数据不完整」角标（P5 的统一出口）。
 *
 * 界面上一律用它表达 `QualityNote`：有标记才渲染，短文案说明是哪一类，
 * 悬停给出完整说明。**不用颜色单独表意**——文案 + 图标始终都在。
 */
export function QualityBadge({
  notes,
  className,
}: {
  notes: QualityNote[] | null | undefined
  className?: string
}) {
  if (!notes || notes.length === 0) return null
  const label = qualityLabel(notes)
  const detail = qualityDetail(notes)
  return (
    <Badge
      tone="amber"
      className={`quality-badge${className ? ` ${className}` : ''}`}
      title={detail}
      role="note"
      aria-label={detail}
    >
      <AlertTriangle size={11} aria-hidden="true" />
      {label}
    </Badge>
  )
}
