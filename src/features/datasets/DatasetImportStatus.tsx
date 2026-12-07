import { Clock3 } from 'lucide-react'
import type { DatasetVersion } from '../../lib/datasetApi'

/**
 * 详情页顶部的「导入中 / 导入失败」条。
 *
 * 导入提交后我们会直接把用户带到详情；此时 ready 版本还没有，页面必须说清
 * 后台还在跑，而不是只显示旧版本或「尚未导入」。
 */
export function DatasetImportStatus({
  version,
  onOpenTasks,
}: {
  version: DatasetVersion
  onOpenTasks: () => void
}) {
  const label = version.version_num > 0 ? `v${version.version_num}` : '本次导入'
  return (
    <div className={`dataset-import-status dataset-import-status--${version.status}`} role="status">
      <Clock3 size={14} aria-hidden="true" />
      <span className="dataset-import-status__text">
        {version.status === 'failed'
          ? `${label}失败${version.error_message ? `：${version.error_message}` : ''}`
          : version.version_num > 0
            ? `正在导入 v${version.version_num}…`
            : '正在导入…'}
      </span>
      <button type="button" className="dataset-import-status__link" onClick={onOpenTasks}>
        任务中心
      </button>
    </div>
  )
}
