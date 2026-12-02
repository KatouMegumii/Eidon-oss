import { FileText, Plus } from 'lucide-react'
import { Button } from '../../components/controls/Button'
import { relativeTime } from '../../lib/time'
import type { CanvasPage } from '../../lib/pageApi'

/**
 * 项目概览的「页面」区块（2026-10-22，判据 7）。
 *
 * 三种态：列表 / 空（给主按钮）/ 列表本身加载失败（给重试）。空区块不装样子，
 * 写"暂无页面"并把人送到真正的创建动作上。
 */
export function ProjectOverviewPagesSection({
  pages,
  error,
  onRetry,
  onCreatePage,
  onOpenPage,
}: {
  pages: CanvasPage[]
  error: string | null
  onRetry: () => void
  onCreatePage: (e: React.MouseEvent<HTMLElement>) => void
  onOpenPage: (pageId: string) => void
}) {
  return (
    <section className="overview-section">
      <div className="overview-section__header">
        <h2 className="overview-section__title">页面</h2>
        <span className="overview-section__count">{pages.length} 个</span>
      </div>
      {error ? (
        <div className="overview-empty-block">
          <span className="overview-empty-block__text">{error}</span>
          <Button variant="secondary" size="sm" onClick={onRetry}>
            重试
          </Button>
        </div>
      ) : pages.length === 0 ? (
        <div className="overview-empty-block">
          <span className="overview-empty-block__text">暂无页面</span>
          <Button variant="primary" size="sm" onClick={onCreatePage}>
            <Plus size={12} className="btn__icon" />
            新建页面
          </Button>
        </div>
      ) : (
        <div className="overview-list">
          {pages.map((page) => (
            <button
              key={page.id}
              className="overview-list-row"
              onClick={() => onOpenPage(page.id)}
              title="打开页面"
            >
              <span className="overview-list-row__icon" aria-hidden="true">
                <FileText size={13} />
              </span>
              <span className="overview-list-row__name">{page.name}</span>
              <span className="overview-list-row__time">{relativeTime(page.updated_at)}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
