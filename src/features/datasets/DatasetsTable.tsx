import { Database, FileText, Layers, Zap } from 'lucide-react'
import {
  formatRowCount,
  sourceKindLabel,
  statusDotClass,
  statusLabel,
} from '../../lib/datasetLabels'
import { relativeTime } from '../../lib/time'
import { getSourceRenderer } from '../../lib/connectorRegistry'
import type { DatasetSummary, SourceKind } from '../../lib/datasetApi'
import { DatasetsRowMenu } from './DatasetsRowMenu'

/**
 * 全局数据集列表的表格（2026-10-22，判据 7：页面只接线）。
 *
 * 从 `DatasetsPage` 搬出来：那一页原来把"状态 + 表格 + 向导 + 确认弹窗"挤在一个 413 行的函数里。
 * 这里只管**渲染一张表**：列顺序、来源图标、状态点、行/字段数、引用数、更新时间。
 */
const CORE_SOURCE_ICONS: Record<string, React.ReactNode> = {
  file: <FileText size={13} />,
  manual: <Zap size={13} />,
  derived: <Layers size={13} />,
}

/** 内核三种查本表，连接器来源查注册表，插件没装用通用的库图标。 */
function sourceIcon(kind: SourceKind): React.ReactNode {
  return CORE_SOURCE_ICONS[kind] ?? getSourceRenderer(kind)?.icon ?? <Database size={13} />
}

export function DatasetsTable({
  datasets,
  selected,
  allChecked,
  onToggleAll,
  onToggleOne,
  onOpen,
  onRename,
  onArchive,
  onDelete,
}: {
  datasets: DatasetSummary[]
  selected: Set<string>
  allChecked: boolean
  onToggleAll: () => void
  onToggleOne: (id: string) => void
  onOpen: (id: string) => void
  onRename: (ds: DatasetSummary) => void
  onArchive: (id: string) => void
  onDelete: (id: string) => void
}) {
  return (
    <div className="dataset-page">
      <div className="dataset-table dataset-table--fill">
        <div className="dataset-table__header">
          <span className="dataset-table__check">
            <input type="checkbox" aria-label="全选" checked={allChecked} onChange={onToggleAll} />
          </span>
          <span>名称</span>
          <span>来源</span>
          <span>版本</span>
          <span>字段数</span>
          <span>行数</span>
          <span>引用项目</span>
          <span>更新时间</span>
          <span />
        </div>
        {datasets.map((ds) => (
          <div
            key={ds.id}
            className="dataset-table__row dataset-table__row--link"
            onClick={() => onOpen(ds.id)}
            title="打开数据集详情"
          >
            <span className="dataset-table__check" onClick={(e) => e.stopPropagation()}>
              <input
                type="checkbox"
                aria-label={`选择 ${ds.name}`}
                checked={selected.has(ds.id)}
                onChange={() => onToggleOne(ds.id)}
              />
            </span>
            <span className="dataset-table__name">{ds.name}</span>
            <span className="dataset-table__source">
              {sourceIcon(ds.source_kind)}
              {sourceKindLabel(ds.source_kind)}
            </span>
            <span className="dataset-table__version">
              <span
                className={`dataset-status-dot ${statusDotClass(ds.import_status, ds.latest_status)}`}
                title={statusLabel(ds.import_status, ds.latest_status)}
                aria-hidden="true"
              />
              {ds.latest_version_num != null ? (
                <span>v{ds.latest_version_num}</span>
              ) : (
                <span className="dataset-table__empty">—</span>
              )}
            </span>
            <span className="dataset-table__rows">
              {ds.field_count != null ? `${ds.field_count} 个字段` : '—'}
            </span>
            <span className="dataset-table__rows">{formatRowCount(ds.latest_row_count)}</span>
            <span className="dataset-table__source">
              {ds.reference_count > 0 ? `${ds.reference_count} 个项目引用` : '未引用'}
            </span>
            <span className="dataset-table__time">{relativeTime(ds.updated_at)}</span>
            <span className="dataset-table__actions" onClick={(e) => e.stopPropagation()}>
              <DatasetsRowMenu
                name={ds.name}
                onOpen={() => onOpen(ds.id)}
                onRename={() => onRename(ds)}
                onArchive={() => onArchive(ds.id)}
                onDelete={() => onDelete(ds.id)}
              />
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
