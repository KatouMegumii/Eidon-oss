import { invoke } from './invoke'

/**
 * 工作区（Workspace）API。
 *
 * 工作区是一个**用户可见、可整个拷走**的文件夹：`eidon.workspace.json` 是它的身份，
 * 里面放这个分析空间的项目、数据集与（P2 起的）页面文件。切换工作区会让应用重启 ——
 * 命令层直接读启动时固定的路径，热切会写出"一半新一半旧"的数据。
 */
export interface WorkspaceInfo {
  schema_version: number
  id: string
  name: string
  created_at: number
  root: string
  db_path: string
  projects_dir: string
  datasets_dir: string
  sql_dir: string
}

export interface RecentWorkspace {
  root: string
  name: string
  last_opened_at: number
  /** 目录 / 清单还能打开（false = 已移动或损坏，界面标灰并允许移除记录）。 */
  exists: boolean
}

export interface WorkspaceIssue {
  kind: 'manifest' | 'database' | 'project' | 'page' | 'index' | 'session' | 'dataset'
  path: string
  message: string
}

export interface WorkspaceHealth {
  root: string
  name: string
  schema_version: number
  projects: number
  pages: number
  versions: number
  sessions: number
  datasets: number
  issues: WorkspaceIssue[]
  issues_truncated: boolean
  checked_at: number
}

/** 切换工作区会中断的任务数（进程重启）。 */
export interface WorkspacePreflight {
  import_jobs: number
  downloads: number
  agent_streams: number
}

export interface WorkspaceOpenResult {
  workspace: WorkspaceInfo
  /** 命令层已经安排重启（前端据此显示"正在重启"，不要假装切换是即时的）。 */
  restart_scheduled: boolean
}

export const workspaceApi = {
  current: (): Promise<WorkspaceInfo> => invoke<WorkspaceInfo>('workspace_current'),

  recent: (): Promise<RecentWorkspace[]> => invoke<RecentWorkspace[]>('workspace_recent'),

  /** 打开一个已有工作区（目录里必须有 `eidon.workspace.json`）。 */
  open: (path: string): Promise<WorkspaceOpenResult> =>
    invoke<WorkspaceOpenResult>('workspace_open', { path }),

  /** 在一个空文件夹里新建工作区；`name` 为空时后端用文件夹名。 */
  create: (path: string, name: string): Promise<WorkspaceOpenResult> =>
    invoke<WorkspaceOpenResult>('workspace_create', { path, name }),

  /** 重命名当前工作区（只改清单与最近列表，不改文件夹名）。 */
  rename: (name: string): Promise<WorkspaceInfo> =>
    invoke<WorkspaceInfo>('workspace_rename', { name }),

  /** 从「最近打开」里移除一条失效记录（不动文件夹）。 */
  forget: (root: string): Promise<boolean> => invoke<boolean>('workspace_forget', { root }),

  /** 在系统文件管理器里打开当前工作区目录。 */
  reveal: (): Promise<boolean> => invoke<boolean>('workspace_reveal'),

  /** 工作区自检：清单 / 库 / 项目 / 页面 / 索引 / 对话 / 数据集。只报告，不修数据。 */
  health: (): Promise<WorkspaceHealth> => invoke<WorkspaceHealth>('workspace_health'),

  /** 重建可重建的缓存（页面索引 / 会话索引）；返回建出来的条数。 */
  repair: (kind: 'page_index' | 'session_index'): Promise<number> =>
    invoke<number>('workspace_repair', { kind }),

  /** 切换前的检查：正在跑的导入 / 下载 / 对话流会被重启中断。 */
  preflight: (): Promise<WorkspacePreflight> => invoke<WorkspacePreflight>('workspace_preflight'),
}
