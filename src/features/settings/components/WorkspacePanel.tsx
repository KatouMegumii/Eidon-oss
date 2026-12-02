/**
 * 设置 → 工作区（2026-11-17）。
 *
 * 做四件事：**看见**当前工作区在哪、**打开**另一个、**新建**一个、**重命名**当前这个
 * （2026-11-17 Step 05：名字只改清单与最近列表，不动文件夹）。
 *
 * 切换工作区不是热切换 —— 后端写完配置会让进程重启（命令层读的是启动时固定的路径）。
 * 所以这里不乐观更新任何缓存：确认之后整块变成「正在重启…」，重启回来读的就是新工作区。
 * 确认框会先问一遍 `workspace_preflight`：有导入 / 下载 / 对话流在跑时把"会中断"说清楚。
 */
import { useEffect, useRef, useState } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FolderOpen, FolderPlus, FolderSearch, Pencil, Upload, X } from 'lucide-react'
import { IconButton } from '../../../components/controls/IconButton'
import { ConfirmDialog } from '../../../components/modals/ConfirmDialog'
import { RenameProjectModal } from '../../../components/modals/RenameProjectModal'
import { useToast } from '../../../components/notifications/useToast'
import { invokeErrorDetail } from '../../../lib/invoke'
import { projectTransferApi } from '../../../lib/projectTransferApi'
import { queryKeys, queryScopes } from '../../../lib/queryKeys'
import { workspaceApi, type WorkspacePreflight } from '../../../lib/workspaceApi'
import { TrashPanel } from './TrashPanel'
import {
  HealthContentRow,
  HealthIssueRows,
  HealthRepairRow,
  HealthResultRow,
} from './WorkspaceHealthRows'
import { useWorkspaceHealth } from './useWorkspaceHealth'
import '../workspacePanel.css'

type Pending = { kind: 'open' | 'create'; path: string; preflight: WorkspacePreflight | null }

/** 文件夹名就是工作区默认名（后端 `name` 为空时也这么取；这里显式给出来是为了确认框能显示）。 */
function nameFromPath(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? '我的工作区'
}

/** 把"会被重启中断"的任务数说成人话；没有就返回空串。 */
function runningText(preflight: WorkspacePreflight | null): string {
  if (!preflight) return ''
  const parts: string[] = []
  if (preflight.import_jobs > 0) parts.push(`${preflight.import_jobs} 个导入任务`)
  if (preflight.downloads > 0) parts.push(`${preflight.downloads} 个下载`)
  if (preflight.agent_streams > 0) parts.push(`${preflight.agent_streams} 个对话流`)
  return parts.join('、')
}

export function WorkspacePanel() {
  const { notify } = useToast()
  const client = useQueryClient()
  const currentQuery = useQuery({
    queryKey: queryKeys.workspaceCurrent(),
    queryFn: workspaceApi.current,
  })
  const recentQuery = useQuery({
    queryKey: queryKeys.workspaceRecent(),
    queryFn: workspaceApi.recent,
  })
  const health = useWorkspaceHealth()
  const [pending, setPending] = useState<Pending | null>(null)
  const [switching, setSwitching] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const resetTimer = useRef<number | null>(null)

  // 重启如果没发生（例如重启失败），不能让按钮永远停用。
  useEffect(() => {
    return () => {
      if (resetTimer.current !== null) window.clearTimeout(resetTimer.current)
    }
  }, [])

  const current = currentQuery.data
  if (!current) return null
  const recent = (recentQuery.data ?? []).filter((row) => row.root !== current.root)

  /** 选好目录之后先问一遍后端"现在有没有在跑的任务"，再弹确认框。 */
  const beginSwitch = async (kind: 'open' | 'create', path: string) => {
    // 检查失败不挡切换：确认框退回原来的通用警告。
    const preflight = await workspaceApi.preflight().catch(() => null)
    setPending({ kind, path, preflight })
  }

  const pick = async (kind: 'open' | 'create') => {
    try {
      const picked = await open({
        directory: true,
        multiple: false,
        title: kind === 'open' ? '选择已有的 Eidon 工作区' : '选择一个空文件夹作为新工作区',
      })
      if (typeof picked === 'string' && picked) {
        await beginSwitch(kind, picked)
      }
    } catch (err) {
      notify('error', '打开文件夹选择器失败', invokeErrorDetail(err))
    }
  }

  /** 重命名只改清单 / 最近列表：把返回的新名字直接写回缓存，等重启后自然一致。 */
  const rename = async (name: string) => {
    try {
      const updated = await workspaceApi.rename(name)
      client.setQueryData(queryKeys.workspaceCurrent(), updated)
      await client.invalidateQueries({ queryKey: queryKeys.workspaceRecent() })
      notify('success', '工作区已重命名')
    } catch (err) {
      notify('error', '重命名工作区失败', invokeErrorDetail(err))
      throw err
    }
  }

  const forget = async (root: string) => {
    try {
      await workspaceApi.forget(root)
      await client.invalidateQueries({ queryKey: queryKeys.workspaceRecent() })
    } catch (err) {
      notify('error', '移除记录失败', invokeErrorDetail(err))
    }
  }

  /** 从一个 `.eidon-project` 导入项目：身份由后端重新发，可重复导入。 */
  const importProject = async () => {
    try {
      const picked = await open({
        directory: false,
        multiple: false,
        title: '选择 Eidon 项目包',
        filters: [{ name: 'Eidon 项目', extensions: ['eidon-project'] }],
      })
      if (typeof picked !== 'string' || !picked) return
      const result = await projectTransferApi.importProject(picked)
      await client.invalidateQueries({ queryKey: queryScopes.projects })
      await client.invalidateQueries({ queryKey: queryScopes.projectDatasets })
      const missing = result.missing_dataset_ids.length
      notify(
        'success',
        `已导入「${result.project.name}」`,
        `${result.pages} 个页面 · ${result.sessions} 段对话` +
          (result.datasets_imported > 0 ? ` · ${result.datasets_imported} 个数据集` : '') +
          (missing > 0 ? `；有 ${missing} 个数据集引用没带过来` : ''),
      )
    } catch (err) {
      notify('error', '导入项目失败', invokeErrorDetail(err))
    }
  }

  const reveal = async () => {
    try {
      await workspaceApi.reveal()
    } catch (err) {
      notify('error', '打开工作区目录失败', invokeErrorDetail(err))
    }
  }

  const confirm = async () => {
    if (!pending) return
    setSwitching(true)
    try {
      const result =
        pending.kind === 'open'
          ? await workspaceApi.open(pending.path)
          : await workspaceApi.create(pending.path, nameFromPath(pending.path))
      if (!result.restart_scheduled) {
        // 选的就是当前工作区：不用重启，也不该让按钮一直停用。
        setSwitching(false)
        setPending(null)
        notify('success', '已经在这个工作区')
        return
      }
      // 正常情况进程会在 400ms 内重启；这个兜底只防"重启没发生"把界面冻住。
      resetTimer.current = window.setTimeout(() => setSwitching(false), 8000)
    } catch (err) {
      setSwitching(false)
      setPending(null)
      notify(
        'error',
        pending.kind === 'open' ? '打开工作区失败' : '新建工作区失败',
        invokeErrorDetail(err),
      )
    }
  }

  return (
    <>
      <section className="ap-section">
        <div className="ap-section-head">
          <span className="ap-section-title">工作区信息</span>
        </div>
        <div className="ap-rows">
          {/* 生效工作区：名字 + 重命名 + 文件夹路径都靠右，左边只留一行标签。 */}
          <div className="ap-row">
            <span className="ap-row__label">生效工作区</span>
            <div className="wsx-current">
              <span className="wsx-identity">
                <span className="wsx-name__text">{current.name}</span>
                <IconButton label="重命名工作区" size="sm" onClick={() => setRenaming(true)}>
                  <Pencil size={13} aria-hidden="true" />
                </IconButton>
              </span>
              <span className="wsx-sub" title={current.root}>
                {current.root}
              </span>
            </div>
          </div>

          <HealthContentRow health={health.health} />
          <HealthResultRow
            health={health.health}
            error={health.error}
            fetching={health.fetching}
            onRefresh={health.refresh}
          />
          <HealthIssueRows health={health.health} />
        </div>
      </section>

      <section className="ap-section">
        <div className="ap-section-head">
          <span className="ap-section-title">工作区管理</span>
        </div>
        <div className="ap-rows">
          <div className="ap-row">
            <span className="ap-row__label">切换工作区</span>
            {switching ? (
              <span className="wsx-status" role="status">
                正在重启…
              </span>
            ) : (
              <div className="wsx-actions">
                <IconButton
                  label="在 Finder 中显示"
                  hideTitle
                  data-tooltip="在 Finder 中显示"
                  onClick={reveal}
                >
                  <FolderSearch size={16} aria-hidden="true" />
                </IconButton>
                <IconButton
                  label="打开工作区…"
                  hideTitle
                  data-tooltip="打开工作区…"
                  onClick={() => void pick('open')}
                >
                  <FolderOpen size={16} aria-hidden="true" />
                </IconButton>
                <IconButton
                  label="新建工作区…"
                  hideTitle
                  data-tooltip="新建工作区…"
                  onClick={() => void pick('create')}
                >
                  <FolderPlus size={16} aria-hidden="true" />
                </IconButton>
              </div>
            )}
          </div>

          <div className="ap-row">
            <span className="ap-row__label">导入项目</span>
            <IconButton
              label="导入项目…"
              hideTitle
              data-tooltip="从 .eidon-project 导入项目"
              onClick={() => void importProject()}
            >
              <Upload size={16} aria-hidden="true" />
            </IconButton>
          </div>

          <HealthRepairRow repairing={health.repairing} onRepair={(k) => void health.repair(k)} />
        </div>
      </section>

      {recent.length > 0 && (
        <section className="ap-section">
          <div className="ap-section-head">
            <span className="ap-section-title">最近打开</span>
          </div>
          <div className="ap-rows">
            {recent.map((row) => (
              <div key={row.root} className={`ap-row${row.exists ? '' : ' wsx-row--missing'}`}>
                <button
                  type="button"
                  className="wsx-recent__open"
                  onClick={() => void beginSwitch('open', row.root)}
                  disabled={switching || !row.exists}
                >
                  <span className="ap-row__label">{row.name}</span>
                  <span className="wsx-path" title={row.root}>
                    {row.root}
                  </span>
                </button>
                <span className="wsx-actions">
                  {!row.exists && <span className="wsx-row__state">已移动或不可用</span>}
                  {!row.exists && (
                    <IconButton
                      label="移除这条记录"
                      size="sm"
                      disabled={switching}
                      onClick={() => void forget(row.root)}
                    >
                      <X size={13} aria-hidden="true" />
                    </IconButton>
                  )}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      <TrashPanel />

      {renaming && (
        <RenameProjectModal
          noun="工作区"
          currentName={current.name}
          onClose={() => setRenaming(false)}
          onRename={rename}
        />
      )}

      {pending && (
        <ConfirmDialog
          title={pending.kind === 'open' ? '打开工作区' : '新建工作区'}
          confirmLabel={
            runningText(pending.preflight)
              ? '仍要切换'
              : pending.kind === 'open'
                ? '打开并重启'
                : '新建并重启'
          }
          message={
            <>
              将切换到 <code className="wsx-confirm__path">{pending.path}</code>
              {pending.kind === 'create' && `（工作区名：${nameFromPath(pending.path)}）`}
            </>
          }
          warning={
            <>
              {runningText(pending.preflight) && (
                <>
                  当前有 <strong>{runningText(pending.preflight)}</strong> 正在运行，
                  切换会中断它们。
                </>
              )}
              应用会重新启动。未发送的对话内容会丢失；画布与设置已即时保存。
            </>
          }
          onClose={() => setPending(null)}
          onConfirm={confirm}
        />
      )}
    </>
  )
}
