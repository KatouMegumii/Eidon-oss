import { ListTodo, MessageSquare, Upload } from 'lucide-react'
import { Button } from '../../components/controls/Button'

/**
 * 首页顶部：工作区身份、三个计数、两个主行动。
 *
 * 计数是「真实存在的对象数量」，不是使用量统计；普通用户一眼能对上自己建过的东西。
 * 有进行中 / 失败的导入时，下面多一条窄横幅，把注意力带去任务中心。
 */
export function HomeHero({
  workspaceName,
  counts,
  jobs,
  onNewChat,
  onImport,
  onTasks,
}: {
  workspaceName: string
  counts: { projects: number; datasets: number; sessions: number }
  jobs: { running: number; failed: number }
  onNewChat: () => void
  onImport: () => void
  onTasks: () => void
}) {
  return (
    <header className="home__hero">
      <div className="home__intro">
        <h1 className="home__title">{workspaceName}</h1>
        <p className="home__counts">
          {counts.projects} 个项目 · {counts.datasets} 个数据集 · {counts.sessions} 个会话
        </p>
      </div>
      <div className="home__actions">
        <Button variant="secondary" onClick={onImport}>
          <Upload size={14} className="btn__icon" />
          导入数据
        </Button>
        <Button variant="primary" onClick={onNewChat}>
          <MessageSquare size={14} className="btn__icon" />
          新会话
        </Button>
      </div>
      {(jobs.running > 0 || jobs.failed > 0) && (
        <button type="button" className="home__task-banner" onClick={onTasks}>
          <ListTodo size={15} aria-hidden="true" />
          <span>
            {jobs.running > 0 && `${jobs.running} 个导入任务进行中`}
            {jobs.running > 0 && jobs.failed > 0 && ' · '}
            {jobs.failed > 0 && `${jobs.failed} 个失败`}
          </span>
          <span className="home__task-link">任务中心 →</span>
        </button>
      )}
    </header>
  )
}
