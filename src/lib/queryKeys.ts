/**
 * TanStack Query 的 key（唯一出处，2026-11-02）。
 *
 * 为什么单列一个文件：`store`（改完数据要失效）与 `lib/ai/currentView`（AI 工具读缓存）
 * 都要用这些 key，而**内核不能 import 功能切片**（`pnpm arch` 的层间规则）。
 * 放 `lib` 之后两边都能引用，key 也不会被抄成两份。别处不许内联写 key 数组（`queryKeys.test` 钉住）。
 */

/**
 * 一类数据的**全部**缓存（不管参数），失效时用它。
 *
 * 为什么要单列（2026-11-04）：`invalidateQueries` 按前缀匹配，`queryKeys.datasetUsage()` 不传 id
 * 得到的是 `['dataset-usage', null]`，只匹配"没有 id"那一份 —— 加 / 删引用后想刷新所有数据集的
 * 使用情况，原来那样写一份都没刷到。要"这一类全刷"就用这里的前缀。
 */
export const queryScopes = {
  projects: ['projects'],
  sidebarPrefs: ['sidebar-prefs'],
  projectPages: ['project-pages'],
  projectSessions: ['project-sessions'],
  workspaceDatasets: ['workspace-datasets'],
  projectDatasets: ['project-datasets'],
  datasetDetail: ['dataset-detail'],
  datasetUsage: ['dataset-usage'],
  workspaceModelSources: ['workspace-model-sources'],
  versionFields: ['version-fields'],
  importJobs: ['import-jobs'],
  versionSample: ['version-sample'],
  /** 图表组件取数（按「版本 + 计划指纹」缓存，改通道才重跑）。 */
  chartQuery: ['chart-query'],
  /** 跨会话记忆（设置 → 记忆）。 */
  memories: ['agent-memories'],
  /** 当前 / 最近工作区（设置 → 工作区）。 */
  workspaces: ['workspaces'],
  /** 回收站（设置 → 工作区 → 回收站）。 */
  trash: ['trash'],
  /** Token 活动热力图（设置 → 统计与凭证）。 */
  tokenActivity: ['token-activity'],
  /** AI 端点（设置 → 模型 API）与各端点的模型列表。 */
  aiEndpoints: ['ai-endpoints'],
  /** 数据连接（设置 → 数据接入；数据库导入向导里选连接）。 */
  dataConnections: ['data-connections'],
  /** 密钥存在系统密钥库还是本机文件（设置 → 账户）。 */
  secretStorage: ['secret-storage'],
  /** 本机资料（侧栏账户块 / 设置 → 账户）。 */
  localProfile: ['local-profile'],
  /** 全局会话列表（首页「最近会话」；侧栏按项目分开拉）。 */
  agentSessions: ['agent-sessions'],
  /** 运行账本（设置 → 用量：按模型数运行次数）。 */
  agentRuns: ['agent-runs'],
} as const

export const queryKeys = {
  /** 项目列表（后端按最近打开排序）。 */
  projects: () => [...queryScopes.projects] as const,
  /** 侧栏偏好（排序 / 折叠 / 置顶）；整份读写，没有参数。 */
  sidebarPrefs: () => [...queryScopes.sidebarPrefs] as const,
  /** 某个项目的页面（按创建顺序）。 */
  projectPages: (projectId: string) => [...queryScopes.projectPages, projectId] as const,
  /** 某个项目的对话（最近使用在前，后端已排好）。 */
  projectSessions: (projectId: string) => [...queryScopes.projectSessions, projectId] as const,
  /** 工作区数据集列表；`includeArchived` 不同是两份数据。 */
  workspaceDatasets: (includeArchived = false) =>
    [...queryScopes.workspaceDatasets, includeArchived] as const,
  /** 某个项目内引用的数据集列表。 */
  projectDatasets: (projectId?: string) =>
    [...queryScopes.projectDatasets, projectId ?? null] as const,
  /** 某个数据集的详情。 */
  datasetDetail: (datasetId?: string) => [...queryScopes.datasetDetail, datasetId ?? null] as const,
  /** 某个数据集的使用情况。 */
  datasetUsage: (datasetId?: string) => [...queryScopes.datasetUsage, datasetId ?? null] as const,
  /** 「可当作来源的版本」：工作区里所有数据集的每个 ready 版本（加工编辑器 / 复合向导）。 */
  workspaceModelSources: () => [...queryScopes.workspaceModelSources] as const,
  /** 某个版本的可见字段。 */
  versionFields: (versionId: string) => [...queryScopes.versionFields, versionId] as const,
  /** 工作区最近的导入任务（任务中心，最新在前）。 */
  importJobs: () => [...queryScopes.importJobs] as const,
  /** 某个版本的第一页数据（字段编辑框里的"样例值"）。 */
  versionSample: (versionId: string) => [...queryScopes.versionSample, versionId] as const,
  /**
   * 图表查询缓存键。
   *
   * 指纹 = `QueryPlan` 的 JSON：**只有计划真的变了才重跑**。拖动画布、改样式、
   * 切页签都不会动这份 key —— 否则每次拖动都打一次 DuckDB。
   */
  chartQuery: (fingerprint: string) => [...queryScopes.chartQuery, fingerprint] as const,
  /** 跨会话记忆（设置 → 记忆；最近更新的在前）。 */
  memories: () => [...queryScopes.memories] as const,
  /** 当前工作区（启动时固定，切换会重启）。 */
  workspaceCurrent: () => [...queryScopes.workspaces, 'current'] as const,
  /** 全局会话列表（首页；按 updated_at 倒序）。 */
  agentSessions: () => [...queryScopes.agentSessions] as const,
  /** 跨会话最近运行（用量页按模型数次数）。 */
  agentRuns: () => [...queryScopes.agentRuns] as const,
  /** 最近打开过的工作区。 */
  workspaceRecent: () => [...queryScopes.workspaces, 'recent'] as const,
  /** 回收站条目（最近删除在前）。 */
  trashList: () => [...queryScopes.trash] as const,
  /** Token 活动热力图（设置 → 统计与凭证）：运行账本按天合计。 */
  tokenActivity: () => [...queryScopes.tokenActivity] as const,
  /** AI 端点列表（设置 → 模型 API；与助手面板的端点选择同一份后端数据）。 */
  aiEndpoints: () => [...queryScopes.aiEndpoints, 'list'] as const,
  /** 某个端点的模型列表。 */
  aiEndpointModels: (id: string) => [...queryScopes.aiEndpoints, 'models', id] as const,
  /** 某个端点的额度（模型提供方给得出才有）。 */
  aiEndpointQuota: (id: string) => [...queryScopes.aiEndpoints, 'quota', id] as const,
  /** 数据连接列表（最近用过的在前）。 */
  dataConnections: () => [...queryScopes.dataConnections] as const,
  secretStorage: () => [...queryScopes.secretStorage] as const,
  localProfile: () => [...queryScopes.localProfile] as const,
  /** 工作区自检（设置 → 工作区；启动时也读一次给 toast）。 */
  workspaceHealth: () => [...queryScopes.workspaces, 'health'] as const,
}
