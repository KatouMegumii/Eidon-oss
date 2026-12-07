import { MessageSquare } from 'lucide-react'
import { Skeleton } from '../../components/states/Skeleton'
import { relativeTimeFromSeconds } from '../../lib/time'
import type { AgentSession, AgentRunStatus } from '../../lib/agentSessionApi'
import type { HomeSection } from './useHomeData'

const STATUS_LABEL: Record<AgentRunStatus, string> = {
  running: '进行中',
  done: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

/** 最近会话（全局，跨项目）。行是按钮，键盘可直接打开。 */
export function HomeSessions({
  section,
  projectName,
  onOpen,
}: {
  section: HomeSection<AgentSession>
  projectName: (projectId: string | null) => string
  onOpen: (sessionId: string) => void
}) {
  return (
    <section className="home-section" aria-labelledby="home-sessions-title">
      <div className="home-section__head">
        <h2 className="home-section__title" id="home-sessions-title">
          最近会话
        </h2>
        {!section.loading && !section.error && (
          <span className="home-section__count">{section.items.length}</span>
        )}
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
        <p className="home-section__empty">还没有会话</p>
      ) : (
        <div className="home-rows">
          {section.items.map((s) => (
            <button type="button" className="home-row" key={s.id} onClick={() => onOpen(s.id)}>
              <span className="home-row__icon">
                <MessageSquare size={15} aria-hidden="true" />
              </span>
              <span className="home-row__main">
                <span className="home-row__name">{s.title}</span>
                <span className="home-row__meta">
                  {projectName(s.project_id)} · {STATUS_LABEL[s.status] ?? s.status}
                </span>
              </span>
              <span className="home-row__time">{relativeTimeFromSeconds(s.updated_at)}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
