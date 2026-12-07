import { ChevronRight, Database } from 'lucide-react'
import { Skeleton } from '../../components/states/Skeleton'
import { formatRowCount, sourceKindLabel } from '../../lib/datasetLabels'
import { relativeTime } from '../../lib/time'
import type { DatasetSummary } from '../../lib/datasetApi'
import type { HomeSection } from './useHomeData'

/** 最近数据集。行点进详情，标题右侧「查看全部」进数据集列表。 */
export function HomeDatasets({
  section,
  onOpen,
  onOpenAll,
}: {
  section: HomeSection<DatasetSummary>
  onOpen: (datasetId: string) => void
  onOpenAll: () => void
}) {
  return (
    <section className="home-section" aria-labelledby="home-datasets-title">
      <div className="home-section__head">
        <h2 className="home-section__title" id="home-datasets-title">
          最近数据集
        </h2>
        <button type="button" className="home-section__all" onClick={onOpenAll}>
          查看全部
          <ChevronRight size={13} aria-hidden="true" />
        </button>
      </div>
      {section.loading ? (
        <div className="home-rows" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div className="home-row home-row--skeleton" key={i}>
              <Skeleton className="home-row__skel-main" />
            </div>
          ))}
        </div>
      ) : section.error ? (
        <div className="home-section__state">
          <span>{section.error}</span>
          <button type="button" className="home-section__retry" onClick={section.retry}>
            重试
          </button>
        </div>
      ) : section.items.length === 0 ? (
        <p className="home-section__empty">还没有数据集</p>
      ) : (
        <div className="home-rows">
          {section.items.map((ds) => (
            <button type="button" className="home-row" key={ds.id} onClick={() => onOpen(ds.id)}>
              <span className="home-row__icon">
                <Database size={15} aria-hidden="true" />
              </span>
              <span className="home-row__main">
                <span className="home-row__name">{ds.name}</span>
                <span className="home-row__meta">
                  {sourceKindLabel(ds.source_kind)}
                  {ds.latest_version_num != null && ` · v${ds.latest_version_num}`}
                  {` · ${formatRowCount(ds.latest_row_count)}`}
                </span>
              </span>
              <span className="home-row__time">{relativeTime(ds.updated_at)}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
