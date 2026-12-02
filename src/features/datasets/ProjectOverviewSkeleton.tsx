import { Skeleton } from '../../components/states/Skeleton'

/**
 * 项目概览的骨架屏（2026-10-30）。
 *
 * 这里原来是 `LoadingState`（转圈 + "加载项目…"）。概览的形状是固定的 ——
 * 两节（页面 / 数据集），每节一条标题 + 若干行 —— 所以按内容铺骨架比转圈更接近
 * 用户马上要看到的东西（跟数据集列表 / 详情同一口径）。
 */
export function ProjectOverviewSkeleton() {
  return (
    <div className="overview-skeleton" role="status" aria-label="加载项目">
      {[0, 1].map((section) => (
        <section className="overview-section" key={section} aria-hidden="true">
          <div className="overview-section__header">
            <Skeleton className="skel-line" style={{ width: 64 }} />
            <Skeleton className="skel-line" style={{ width: 32 }} />
          </div>
          <div className="overview-skeleton__rows">
            {[0, 1, 2].map((row) => (
              <Skeleton
                key={row}
                className="skel-line"
                style={{ width: `${68 - row * 9 - section * 6}%` }}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
