import { useEffect, useRef, useState } from 'react'
import { ExternalLink, ListTodo, RotateCcw, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useImportJobActions, useImportJobs } from '../../hooks/useImportJobs'
import { IMPORT_SESSION_START as sessionStart } from '../../lib/importJobs'
import type { ImportJobWithDataset } from '../../lib/importJobApi'
import { AppInvokeError } from '../../lib/invoke'
import { EmptyState } from '../../components/states/EmptyState'
import { JobRow } from './JobRow'
import styles from './tasks.module.css'

/**
 * 任务中心页面（独立路由 `/tasks`）— 工作区级后台任务总览。
 * 数据来自真实持久化查询 `list_all_import_jobs`；任务跨路由持续运行，
 * 本页只负责查看/取消/导航，关闭页面不取消任何任务。
 */
export default function TasksPage() {
  const navigate = useNavigate()
  // 进页面就重拉一次（`staleTime: 0`），运行中的进度由事件写回同一份缓存
  const { jobs: allJobs, loading, error } = useImportJobs()
  const { cancel: cancelJob } = useImportJobActions()

  const handleCancel = async (id: string) => {
    try {
      await cancelJob(id)
    } catch (err) {
      console.warn(err instanceof AppInvokeError ? err.message : String(err))
    }
  }

  const handleView = (job: ImportJobWithDataset) => {
    navigate(`/datasets/${job.dataset_id}`)
  }

  // 本次应用打开后产生的任务（created_at >= sessionStart）；历史任务收纳。
  const active = allJobs.filter(
    (j) => (j.status === 'running' || j.status === 'pending') && j.created_at >= sessionStart,
  )
  // 本次会话的历史（非进行中且属于本次会话）→ 展示在「历史」折叠区。
  const history = allJobs.filter(
    (j) => j.status !== 'running' && j.status !== 'pending' && j.created_at >= sessionStart,
  )
  // 更早的历史（本次会话之前）→ 单独一组「更早」，默认收起。
  const older = allJobs.filter((j) => j.created_at < sessionStart)

  // 是否有"本次会话"的任务（进行中 + 最近完成）。
  const hasRecent = active.length > 0 || history.length > 0

  /**
   * 「更早的历史」的默认开合（用户 2026-11-06）：
   * 没有最近任务时**默认展开**（页面上就它一份内容，不该再让人多一次点击），
   * 有最近任务时默认收起。
   *
   * 只在**数据第一次到齐**时定一次，之后由用户自己开合 —— 否则每次刷新数据都会
   * 把用户手动展开的那一下按回去。
   */
  const [olderOpen, setOlderOpen] = useState(false)
  const olderInit = useRef(false)
  useEffect(() => {
    if (olderInit.current || loading) return
    olderInit.current = true
    setOlderOpen(!hasRecent)
  }, [loading, hasRecent])

  return (
    <>
      {/* Context title lives in the topbar (任务中心) — no duplicate h1 here
          (design doc §9). */}
      {loading && <p className="import-panel__empty">加载中…</p>}
      {error && <p className={styles.jobItemError}>{error}</p>}

      {!loading && !error && allJobs.length === 0 && (
        <EmptyState
          title="暂无任务"
          description="导入开始后，可在这里查看进度。"
          icon={<ListTodo size={24} strokeWidth={1.4} />}
        />
      )}

      {/* 启动后还没有新任务，但存在更早的历史 → 给一个诚实的提示，别让页面
          只剩一个孤零零的「更早的历史」。 */}
      {!loading && !error && !hasRecent && older.length > 0 && (
        <p className="task-center__hint">还没有最近任务。启动新的导入后，进度会实时显示在这里。</p>
      )}

      {active.length > 0 && (
        <div className="page-section">
          <div className="task-center__group-label">进行中（{active.length}）</div>
          <div className="import-panel">
            {active.map((job) => (
              <JobRow
                key={job.id}
                job={job}
                action={
                  <button
                    className={styles.jobItemCancelBtn}
                    title="取消"
                    onClick={() => void handleCancel(job.id)}
                  >
                    <X size={11} />
                  </button>
                }
              />
            ))}
          </div>
        </div>
      )}

      {history.length > 0 && (
        <div className="page-section">
          <div className="task-center__group-label">最近完成（{history.length}）</div>
          <div className="import-panel">
            {history.map((job) => (
              <JobRow
                key={job.id}
                job={job}
                action={
                  <>
                    <button
                      className={styles.jobItemRetryBtn}
                      title="查看结果"
                      onClick={() => handleView(job)}
                    >
                      <ExternalLink size={11} />
                    </button>
                    {job.status === 'failed' && (
                      <button
                        className={styles.jobItemRetryBtn}
                        title="重新导入"
                        onClick={() => handleView(job)}
                      >
                        <RotateCcw size={11} />
                      </button>
                    )}
                  </>
                }
              />
            ))}
          </div>
        </div>
      )}

      {/* 更早的历史（本次打开之前的任务）— 收纳展示。 */}
      {older.length > 0 && (
        <div className="page-section">
          <details
            className="import-panel"
            open={olderOpen}
            onToggle={(e) => setOlderOpen(e.currentTarget.open)}
          >
            <summary className="task-center__group-label">更早的历史（{older.length}）</summary>
            <div>
              {older.map((job) => (
                <JobRow key={job.id} job={job} />
              ))}
            </div>
          </details>
        </div>
      )}
    </>
  )
}
