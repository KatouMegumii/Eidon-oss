import { Skeleton } from './Skeleton'

/**
 * Skeleton screen for the dataset detail page — mirrors the real layout
 * (identity band + summary, then the fields | preview split) with pulsing
 * placeholders, so the wait reads as "content is coming" rather than a
 * blank/frozen page. Shows from first paint through detail load.
 */
export function DatasetDetailSkeleton() {
  return (
    <>
      <div className="dataset-detail-page-head">
        <div className="page-header">
          <div className="page-header__left">
            <div className="dataset-detail-title">
              <Skeleton className="skel-title" />
            </div>
            <Skeleton className="skel-chip" />
            <Skeleton className="skel-updated" />
          </div>
          <div className="ds-summary">
            <Skeleton className="skel-stat" />
            <Skeleton className="skel-sep" />
            <Skeleton className="skel-stat" />
            <Skeleton className="skel-sep" />
            <Skeleton className="skel-stat" />
          </div>
        </div>
      </div>
      <div className="pane-root">
        <div className="pane-split">
          <div className="pane pane--fields" style={{ width: 260 }}>
            <div className="pane-title">
              <Skeleton className="skel-line" style={{ width: 72 }} />
            </div>
            <div className="pane-box">
              {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
                <Skeleton key={i} className="skel-field-row" />
              ))}
            </div>
          </div>
          <div className="pane pane--grow">
            <div className="pane-title-row">
              <Skeleton className="skel-line" style={{ width: 80 }} />
            </div>
            <div className="pane-box">
              <Skeleton className="skel-preview-head" />
              <Skeleton className="skel-table" />
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
