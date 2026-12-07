import { getSourceRenderer } from './connectorRegistry'
import type { SourceKind, VersionStatus } from './datasetApi'

const CORE_SOURCE_LABELS: Record<string, string> = {
  file: '文件',
  manual: '粘贴数据',
  derived: '复合',
}

/** 来源名：内核三种查本表，其余查连接器注册表；都查不到就原样显示 kind（插件没装）。 */
export function sourceKindLabel(kind: SourceKind): string {
  return CORE_SOURCE_LABELS[kind] ?? getSourceRenderer(kind)?.label ?? kind
}

export const VERSION_STATUS_LABELS: Record<VersionStatus, string> = {
  creating: '处理中',
  ready: '可用',
  failed: '失败',
}

/** 导入状态（来自 import_jobs.status）→ 展示文案。
 *  概览页「本项目引用数据集」与全局数据集列表共用同一映射，保持同步。
 *  （2026-11-03 删掉了从没被读过的 `cls: 'badge badge--*'` 字段：徽章色走 `<Badge tone>`，
 *  而且 Badge 的类名哈希以后，手拼的字符串本来也挂不上样式。） */
export const IMPORT_STATUS: Record<string, { label: string }> = {
  pending: { label: '等待中' },
  running: { label: '导入中' },
  completed: { label: '已导入' },
  failed: { label: '导入失败' },
  cancelled: { label: '已取消' },
  interrupted: { label: '已中断' },
}

/** 状态圆点颜色 class（粗圆点表示导入/版本状态，文字用 title 提供）。 */
export function statusDotClass(
  importStatus: string | null | undefined,
  latestStatus: VersionStatus | null | undefined,
): string {
  switch (importStatus) {
    case 'completed':
      return 'dataset-status-dot--green'
    case 'running':
      return 'dataset-status-dot--blue'
    case 'failed':
      return 'dataset-status-dot--red'
    case 'pending':
      return 'dataset-status-dot--amber'
    case 'cancelled':
    case 'interrupted':
      return 'dataset-status-dot--gray'
    default:
      break
  }
  switch (latestStatus) {
    case 'ready':
      return 'dataset-status-dot--green'
    case 'creating':
      return 'dataset-status-dot--blue'
    case 'failed':
      return 'dataset-status-dot--red'
    default:
      return 'dataset-status-dot--gray'
  }
}

/** 状态文字（title / 无障碍用）。 */
export function statusLabel(
  importStatus: string | null | undefined,
  latestStatus: VersionStatus | null | undefined,
): string {
  if (importStatus && IMPORT_STATUS[importStatus]) return IMPORT_STATUS[importStatus].label
  if (latestStatus && VERSION_STATUS_LABELS[latestStatus])
    return VERSION_STATUS_LABELS[latestStatus]
  return '—'
}

export function formatRowCount(count: number | null | undefined): string {
  if (count == null) return '—'
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M 行`
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K 行`
  return `${count} 行`
}
