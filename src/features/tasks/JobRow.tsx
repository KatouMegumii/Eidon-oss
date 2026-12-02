import type { ReactNode } from 'react'
import { AlertCircle, Ban, CheckCircle, Loader, XCircle } from 'lucide-react'
import type { ImportJobWithDataset } from '../../lib/importJobApi'
import { relativeTime } from '../../lib/time'
import styles from './tasks.module.css'

/**
 * 一行导入任务（任务中心里「进行中 / 最近完成 / 更早的历史」三处共用）。
 *
 * 抽出来的理由：这三处原来是**逐字相同的三段 JSX**（各 ~20 行），差别只有右侧那枚动作按钮
 * （进行中是「取消」，完成是「查看结果 / 重新导入」）。多一段一样的 markup，就多一处
 * "改了一处忘了另一处"的机会 —— 而这三段是同一个列表的不同分组，没有理由长成三份。
 *
 * 进度条按**状态**推导（`pending` / `running` 才有）：这样调用方不用再传一个开关，
 * 也不会出现"已完成的卡片底下留一条 100% 的条"这种视觉漂移。
 */
const STATUS_LABEL: Record<ImportJobWithDataset['status'], string> = {
  pending: '等待中',
  running: '导入中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
  interrupted: '已中断',
}

function statusIcon(status: ImportJobWithDataset['status']) {
  switch (status) {
    case 'completed':
      return (
        <CheckCircle
          size={13}
          className={`${styles.jobItemStatusIcon} ${styles.jobItemStatusIconOk}`}
        />
      )
    case 'running':
    case 'pending':
      return (
        <Loader
          size={13}
          className={`${styles.jobItemStatusIcon} ${styles.jobItemStatusIconRunning}`}
        />
      )
    case 'failed':
      return (
        <XCircle
          size={13}
          className={`${styles.jobItemStatusIcon} ${styles.jobItemStatusIconError}`}
        />
      )
    case 'cancelled':
      return (
        <Ban size={13} className={`${styles.jobItemStatusIcon} ${styles.jobItemStatusIconMuted}`} />
      )
    default:
      return (
        <AlertCircle
          size={13}
          className={`${styles.jobItemStatusIcon} ${styles.jobItemStatusIconWarn}`}
        />
      )
  }
}

export function JobRow({
  job,
  action,
}: {
  job: ImportJobWithDataset
  /** 右侧动作（取消 / 查看结果 / 重新导入）。不传就只展示。 */
  action?: ReactNode
}) {
  const running = job.status === 'running' || job.status === 'pending'
  return (
    <div className={styles.jobItem}>
      <div className={styles.jobItemRow}>
        {statusIcon(job.status)}
        <span className={styles.jobItemLabel}>
          {STATUS_LABEL[job.status]}
          {job.current_step ? ` — ${job.current_step}` : ''}
        </span>
        <span className={styles.jobItemRows}>
          {job.rows_processed > 0 ? `${job.rows_processed.toLocaleString()} 行` : ''}
        </span>
        {action}
      </div>
      <div className={styles.jobItemMeta}>
        <span className={styles.jobItemDataset}>{job.dataset_name}</span>
        <span className={styles.jobItemTime}>{relativeTime(job.created_at)}</span>
      </div>
      {running && (
        <div className={styles.jobItemProgressTrack}>
          <div className={styles.jobItemProgressFill} style={{ width: `${job.progress}%` }} />
        </div>
      )}
      {job.error_message && <p className={styles.jobItemError}>{job.error_message}</p>}
      {job.warnings && job.warnings.length > 0 && (
        <div className={styles.jobItemWarnings}>
          {job.warnings.map((w, i) => (
            <p key={i} className={styles.jobItemWarning}>
              {w}
            </p>
          ))}
        </div>
      )}
    </div>
  )
}
