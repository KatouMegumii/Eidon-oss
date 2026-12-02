import { Database, Layers, Plus, Unlink, Zap } from 'lucide-react'
import { Button } from '../../components/controls/Button'
import { formatRowCount, statusDotClass, statusLabel } from '../../lib/datasetLabels'
import { relativeTime } from '../../lib/time'
import { getSourceRenderer } from '../../lib/connectorRegistry'
import type { DatasetSummary, SourceKind } from '../../lib/datasetApi'

/**
 * 项目概览的「本项目引用数据集」区块（2026-10-22，判据 7）。
 *
 * 每行深链到**工作区**的数据集详情（带上 projectId）；行尾那枚 `Unlink` 只解除本项目的引用，
 * 不删工作区数据集 —— 第二次确认在页面的确认弹窗里。
 */
const CORE_SOURCE_ICONS: Record<string, React.ReactNode> = {
  file: <Database size={13} />,
  manual: <Zap size={13} />,
  derived: <Layers size={13} />,
}

/** 内核三种查本表，连接器来源查注册表，插件没装用通用的库图标。 */
function sourceIcon(kind: SourceKind): React.ReactNode {
  return CORE_SOURCE_ICONS[kind] ?? getSourceRenderer(kind)?.icon ?? <Database size={13} />
}

export function ProjectOverviewDatasetsSection({
  datasets,
  onOpen,
  onUnlink,
  onReference,
}: {
  datasets: DatasetSummary[]
  onOpen: (datasetId: string) => void
  onUnlink: (dataset: DatasetSummary) => void
  onReference: () => void
}) {
  return (
    <section className="overview-section">
      <div className="overview-section__header">
        <h2 className="overview-section__title">本项目引用数据集</h2>
        <span className="overview-section__count">{datasets.length} 个引用</span>
      </div>

      {datasets.length === 0 ? (
        <div className="overview-empty-block">
          <span className="overview-empty-block__text">暂无已引用的数据集</span>
          <Button variant="primary" size="sm" onClick={onReference}>
            <Plus size={12} className="btn__icon" />
            引用数据集
          </Button>
        </div>
      ) : (
        <div className="overview-dataset-list">
          {datasets.map((ds) => (
            <div
              key={ds.id}
              className="overview-dataset-row"
              onClick={() => onOpen(ds.id)}
              title="打开数据集详情"
            >
              <span className="overview-dataset-row__icon">{sourceIcon(ds.source_kind)}</span>
              <span className="overview-dataset-row__name">{ds.name}</span>
              <span className="overview-dataset-row__status">
                <span
                  className={`dataset-status-dot ${statusDotClass(ds.import_status, ds.latest_status)}`}
                  title={statusLabel(ds.import_status, ds.latest_status)}
                  aria-hidden="true"
                />
                {ds.latest_version_num != null ? (
                  <span className="overview-dataset-row__version">Ver.{ds.latest_version_num}</span>
                ) : (
                  <span className="dataset-table__empty">—</span>
                )}
              </span>
              <span className="overview-dataset-row__fields">
                {ds.field_count != null ? `${ds.field_count} 字段` : '—'}
              </span>
              <span className="overview-dataset-row__rows">
                {formatRowCount(ds.latest_row_count)}
              </span>
              <span className="overview-dataset-row__time">{relativeTime(ds.updated_at)}</span>
              <button
                className="overview-dataset-row__unlink"
                aria-label={`取消引用 ${ds.name}`}
                title="取消引用"
                onClick={(e) => {
                  e.stopPropagation()
                  onUnlink(ds)
                }}
              >
                <Unlink size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
