import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useImportJobs } from '../../hooks/useImportJobs'
import { IMPORT_SESSION_START as sessionStart } from '../../lib/importJobs'
import { useToast } from './useToast'

/**
 * Lives INSIDE the Router (needs useNavigate) and under the ToastProvider.
 * Watches the import-job list (query cache, patched by the Tauri events): when an
 * import job reaches a terminal state (completed / failed) DURING THIS APP
 * SESSION, a bottom-right toast appears on ANY route, with a 查看任务 action.
 *
 * Historical jobs (created before this app launch) never notify — otherwise
 * reopening the app would replay every past completion/failure toast.
 */
export function NotificationBridge() {
  const { jobs: allJobs } = useImportJobs()
  const { notify } = useToast()
  const navigate = useNavigate()

  // Terminal transitions → toast (exactly once per job via ref tracking).
  // Jobs created BEFORE this session are pre-marked as reported so the
  // initial loadAll never replays their terminal toasts.
  const reportedRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    const reported = reportedRef.current
    for (const j of allJobs) {
      const key = `${j.id}:${j.status}`
      if (reported.has(key)) continue
      // Historical job (from a previous app run) — mark seen, never notify.
      if (j.created_at < sessionStart) {
        reported.add(key)
        continue
      }
      reported.add(key)
      const action = { label: '查看任务', onAction: () => navigate('/tasks') }
      if (j.status === 'completed') {
        notify('success', '导入完成', `${j.dataset_name ?? '数据集'} 已就绪`, action)
      } else if (j.status === 'failed') {
        notify(
          'error',
          '导入失败',
          j.error_message ?? `${j.dataset_name ?? '数据集'} 导入失败`,
          action,
        )
      }
    }
  }, [allJobs, notify, navigate])

  return null
}
