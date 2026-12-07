import { useNavigate } from 'react-router-dom'
import { Database } from 'lucide-react'
import { Button } from '../../components/controls/Button'
import { EmptyState } from '../../components/states/EmptyState'
import { ROUTES } from '../../lib/routeUtils'
import { HomeDatasets } from './HomeDatasets'
import { HomeHero } from './HomeHero'
import { HomeSessions } from './HomeSessions'
import { useHomeData } from './useHomeData'
import './home.css'

/**
 * 首页 · 工作台。
 *
 * 只回答三件事：我在哪、上次做到哪、下一步做什么。
 * 不做第二个对话页、不摆假数据、不重复侧栏已有的导航。
 */
export default function HomePage() {
  const navigate = useNavigate()
  const home = useHomeData()

  if (home.isEmpty) {
    return (
      <div className="home home--empty">
        <EmptyState
          title="还没有数据"
          icon={<Database size={24} strokeWidth={1.4} />}
          primaryAction={
            <Button variant="primary" onClick={() => navigate(`${ROUTES.datasets}?new=1`)}>
              导入数据
            </Button>
          }
          secondaryAction={
            <Button variant="secondary" onClick={() => navigate(ROUTES.chat())}>
              新建会话
            </Button>
          }
        />
      </div>
    )
  }

  return (
    <div className="home">
      <HomeHero
        workspaceName={home.workspaceName}
        counts={home.counts}
        jobs={home.jobs}
        onNewChat={() => navigate(ROUTES.chat())}
        onImport={() => navigate(`${ROUTES.datasets}?new=1`)}
        onTasks={() => navigate(ROUTES.tasks)}
      />
      <HomeSessions
        section={home.sessions}
        projectName={home.projectName}
        onOpen={(id) => navigate(ROUTES.chat(id))}
      />
      <HomeDatasets
        section={home.datasets}
        onOpen={(id) => navigate(ROUTES.dataset(id))}
        onOpenAll={() => navigate(ROUTES.datasets)}
      />
    </div>
  )
}
