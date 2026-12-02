import { Skeleton } from './Skeleton'

/**
 * Skeleton screen for the workspace datasets list — keeps the real column
 * header (名称/来源/版本/字段数/行数/引用项目/更新时间) and fakes the rows with
 * pulsing placeholders, so a slow first load doesn't look like a blank page.
 */
const COLUMNS = ['名称', '来源', '版本', '字段数', '行数', '引用项目', '更新时间']

export function DatasetListSkeleton() {
  return (
    <div className="dataset-page">
      <div className="dataset-table dataset-table--fill">
        <div className="dataset-table__header">
          <span className="dataset-table__check" />
          {COLUMNS.map((c) => (
            <span key={c}>{c}</span>
          ))}
        </div>
        {[0, 1, 2, 3, 4, 5, 6].map((i) => (
          <div key={i} className="dataset-table__row">
            <span className="dataset-table__check">
              <Skeleton className="skel-check" />
            </span>
            <span className="dataset-table__name">
              <Skeleton className="skel-name" />
            </span>
            <span className="dataset-table__source">
              <Skeleton className="skel-cell" style={{ width: 48 }} />
            </span>
            <span className="dataset-table__version">
              <Skeleton className="skel-cell" style={{ width: 72 }} />
            </span>
            <span className="dataset-table__rows">
              <Skeleton className="skel-cell" style={{ width: 36 }} />
            </span>
            <span className="dataset-table__rows">
              <Skeleton className="skel-cell" style={{ width: 36 }} />
            </span>
            <span className="dataset-table__source">
              <Skeleton className="skel-cell" style={{ width: 48 }} />
            </span>
            <span className="dataset-table__version">
              <Skeleton className="skel-cell" style={{ width: 96 }} />
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
