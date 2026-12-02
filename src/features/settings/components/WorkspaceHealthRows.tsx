/**
 * 工作区自检的几行（2026-11-17）。
 *
 * 自检不再单占一块：**结果与内容**进「工作区信息」卡，**重建缓存**进「工作区管理」卡 ——
 * 三行都是 `.ap-row`，跟设置里其它页一样（左标签、右控件）。
 */
import { AlertTriangle, CheckCircle2, FileStack, MessagesSquare, RefreshCw } from 'lucide-react'
import { IconButton } from '../../../components/controls/IconButton'
import { relativeTimeFromSeconds } from '../../../lib/time'
import type { WorkspaceHealth } from '../../../lib/workspaceApi'
import type { RepairKind } from './useWorkspaceHealth'
import '../workspaceHealth.css'

/** 规模：项目 / 页面 / 对话 / 数据集 / 版本，一行读完。 */
export function HealthContentRow({ health }: { health: WorkspaceHealth | undefined }) {
  const stats: [string, number][] = health
    ? [
        ['项目', health.projects],
        ['页面', health.pages],
        ['对话', health.sessions],
        ['数据集', health.datasets],
        ['版本', health.versions],
      ]
    : []
  return (
    <div className="ap-row">
      <span className="ap-row__label">内容</span>
      {health ? (
        <div className="wsh__stats">
          {stats.map(([label, value]) => (
            <span key={label} className="wsh__stat" aria-label={`${label} ${value}`}>
              <span className="wsh__stat-value">{value}</span>
              <span className="wsh__stat-label">{label}</span>
            </span>
          ))}
        </div>
      ) : (
        <span className="ap-row__desc">—</span>
      )}
    </div>
  )
}

/** 结论（绿 = 没事 / 红 = 有事）+ 上次检查时间 + 重新检查。 */
export function HealthResultRow({
  health,
  error,
  fetching,
  onRefresh,
}: {
  health: WorkspaceHealth | undefined
  error: unknown
  fetching: boolean
  onRefresh: () => void
}) {
  if (!health) {
    return (
      <div className="ap-row">
        <span className="ap-row__label">检查结果</span>
        <span className="ap-row__desc">
          {error ? `检查失败：${error instanceof Error ? error.message : '未知错误'}` : '检查中…'}
        </span>
      </div>
    )
  }

  const ok = health.issues.length === 0
  return (
    <div className="ap-row">
      <span className="ap-row__label">检查结果</span>
      <div className="wsh__result">
        <span className={`wsh__badge ${ok ? 'wsh__badge--ok' : 'wsh__badge--bad'}`}>
          {ok ? (
            <CheckCircle2 size={14} aria-hidden="true" />
          ) : (
            <AlertTriangle size={14} aria-hidden="true" />
          )}
          <span>{ok ? '未发现问题' : `发现 ${health.issues.length} 个问题`}</span>
        </span>
        <span className="wsh__checked">
          上次检查于 {relativeTimeFromSeconds(health.checked_at)}
        </span>
        <IconButton
          label="重新检查"
          hideTitle
          data-tooltip="重新检查"
          disabled={fetching}
          onClick={onRefresh}
        >
          <RefreshCw size={16} aria-hidden="true" />
        </IconButton>
      </div>
    </div>
  )
}

/** 问题清单：一行一条（标签 + 说明 + 路径），最多列 MAX_SHOWN 条。 */
const MAX_SHOWN = 6
const KIND_LABEL: Record<string, string> = {
  manifest: '清单',
  database: '数据库',
  project: '项目',
  page: '页面',
  index: '索引',
  session: '对话',
  dataset: '数据集',
}

export function HealthIssueRows({ health }: { health: WorkspaceHealth | undefined }) {
  if (!health || health.issues.length === 0) return null
  const shown = health.issues.slice(0, MAX_SHOWN)
  const hidden = health.issues.length - shown.length
  return (
    <div className="wsh__issues" role="list" aria-label="工作区问题">
      {shown.map((issue, index) => (
        <div
          key={`${issue.kind}-${issue.path}-${index}`}
          className="ap-row wsh__issue"
          role="listitem"
        >
          <span className={`wsh__tag wsh__tag--${issue.kind}`}>
            {KIND_LABEL[issue.kind] ?? issue.kind}
          </span>
          <span className="wsh__issue-main">
            <span className="ap-row__label">{issue.message}</span>
            <span className="wsh__path" title={issue.path}>
              {issue.path}
            </span>
          </span>
        </div>
      ))}
      {(hidden > 0 || health.issues_truncated) && (
        <div className="ap-row wsh__more" role="listitem">
          <span className="ap-row__desc">
            {hidden > 0 ? `还有 ${hidden} 项没列出来` : '还有更多问题没列出来'}
            {health.issues_truncated ? '（清单已截断）' : ''}
          </span>
        </div>
      )}
    </div>
  )
}

/** 重建缓存：两个图标按钮，只重建索引、不动文件。 */
export function HealthRepairRow({
  repairing,
  onRepair,
}: {
  repairing: RepairKind | null
  onRepair: (kind: RepairKind) => void
}) {
  return (
    <div className="ap-row">
      <span className="ap-row__label">重建缓存</span>
      <div className="wsh__actions">
        <IconButton
          label="重建页面索引"
          hideTitle
          data-tooltip="重建页面索引"
          disabled={repairing !== null}
          onClick={() => onRepair('page_index')}
        >
          <FileStack size={16} aria-hidden="true" />
        </IconButton>
        <IconButton
          label="重建会话索引"
          hideTitle
          data-tooltip="重建会话索引"
          disabled={repairing !== null}
          onClick={() => onRepair('session_index')}
        >
          <MessagesSquare size={16} aria-hidden="true" />
        </IconButton>
      </div>
    </div>
  )
}
