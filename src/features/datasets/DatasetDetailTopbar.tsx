import { Link2, RefreshCw, Trash2 } from 'lucide-react'
import { ImportSourceMenu } from '../import/index'
import { ContextNameChip } from '../../components/controls/ContextNameChip'
import { usePageActions } from '../../components/layout/usePageActions'
import { usePageContextNode } from '../../components/layout/usePageContext'
import { datasetApi, type DatasetDetail, type DatasetSourceDetail } from '../../lib/datasetApi'
import type { ImportSource } from '../../lib/importSources'

/**
 * 数据集详情页对顶栏的两处注入（2026-10-22，判据 7）。
 *
 * 1. **动作**（右上）：重新导入（下拉选来源）/ 使用情况 / 删除。
 *    「加工定义」那枚入口**故意没有**：定义照旧建、照旧能跑，只是详情页不给入口
 *    （用户："这个页面你先不要了吧，model 留着就好"）。
 * 2. **上下文**（标题）：数据集名做成可点改名的 chip，改完弹二次确认。
 *
 * 两处都只在有 `detail` 时注入；页面卸载时槽位由 hook 自己清空。
 */
export function DatasetDetailTopbar({
  detail,
  datasetId,
  renaming,
  setRenaming,
  setConfirmingRename,
  setShowUsage,
  setSourceDetail,
  setSourceDetailLoading,
  setConfirmingDelete,
  onReimport,
}: {
  detail: DatasetDetail | null
  datasetId: string | undefined
  renaming: boolean
  setRenaming: (on: boolean) => void
  setConfirmingRename: (name: string | null) => void
  setShowUsage: (on: boolean) => void
  setSourceDetail: (d: DatasetSourceDetail | null) => void
  setSourceDetailLoading: (on: boolean) => void
  setConfirmingDelete: (on: boolean) => void
  onReimport: (source: ImportSource) => void
}) {
  usePageActions(
    <>
      <ImportSourceMenu
        icon={<RefreshCw size={16} />}
        tooltip="重新导入"
        ariaLabel="重新导入"
        mode="reimport"
        onSelect={onReimport}
      />
      <button
        className="topbar-icon-btn"
        data-tooltip="来源与引用"
        aria-label="来源与引用"
        onClick={() => {
          setShowUsage(true)
          // 进页面时已经取过来源快照；点开时再取一次，保证刚导入完的版本也是最新的。
          if (datasetId) {
            setSourceDetailLoading(true)
            datasetApi
              .getSourceDetail(datasetId)
              .then(setSourceDetail)
              .catch(() => setSourceDetail(null))
              .finally(() => setSourceDetailLoading(false))
          }
        }}
      >
        <Link2 size={16} />
      </button>
      <button
        className="topbar-icon-btn topbar-icon-btn--danger"
        data-tooltip="删除"
        aria-label="删除"
        onClick={() => setConfirmingDelete(true)}
      >
        <Trash2 size={16} />
      </button>
    </>,
  )

  // 数据集名做成可点改名的上下文节点。
  usePageContextNode(
    detail ? (
      <ContextNameChip
        name={detail.name}
        renaming={renaming}
        ariaLabel="数据集名称"
        onStartRename={() => setRenaming(true)}
        onCancelRename={() => setRenaming(false)}
        onSubmitRename={(name) => {
          const trimmed = name.trim()
          // 未修改（或为空）→ 直接退出编辑，不弹二次确认、不发请求。
          if (!trimmed || trimmed === detail.name) {
            setConfirmingRename(null)
            setRenaming(false)
            return
          }
          setConfirmingRename(name)
        }}
      />
    ) : null,
  )

  return null
}
