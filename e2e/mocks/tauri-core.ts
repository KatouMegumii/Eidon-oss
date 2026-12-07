/**
 * e2e 用的 Tauri `invoke` 替身（只在 `vite.e2e.config.ts` 里通过 alias 生效）。
 *
 * 为什么用 alias 而不是在 `lib/invoke.ts` 里开一个 `if (window.__mock)` 分支：
 * **生产代码不该为测试让路**。alias 只在 e2e 构建里把
 * `@tauri-apps/api/core` 换成本文件，应用代码一行不改、也不知道自己跑在浏览器里。
 *
 * 未登记的命令**不静默**：记到 `window.__e2eUnmocked`，用例最后断言它为空。
 * 这样"加了一个新的启动期命令"会以测试失败的形式暴露，而不是页面悄悄空白。
 */
import { pluginFixtures } from '@eidon/e2e-fixtures'
import { demoFixtures, demoMode } from './demo-fixtures'
import type {
  DatasetDetail,
  DatasetField,
  DatasetSummary,
  DatasetUsage,
  DatasetVersion,
} from '../../src/lib/datasetApi'
import type { DataPreview, FieldProfile, VersionProfile } from '../../src/lib/fileIngestApi'
import type { AgentSession } from '../../src/lib/agentSessionApi'
import type { Project } from '../../src/lib/projectApi'

const project: Project = {
  id: 'p1',
  name: '测试项目',
  description: '',
  created_at: '2026-10-01 10:00:00',
  updated_at: '2026-10-01 10:00:00',
  last_opened_at: '2026-10-01 10:00:00',
}

const summary: DatasetSummary = {
  id: 'd1',
  name: '订单明细',
  source_kind: 'file',
  latest_version_id: 'v1',
  latest_version_num: 1,
  latest_status: 'ready',
  import_status: 'completed',
  latest_row_count: 1200,
  field_count: 6,
  updated_at: '2026-10-01 10:00:00',
  reference_count: 0,
  referenced_by_project_names: [],
}

const detail: DatasetDetail = {
  id: 'd1',
  name: '订单明细',
  source_kind: 'file',
  latest_version_id: 'v1',
  latest_version_num: 1,
  latest_status: 'ready',
  latest_row_count: 1200,
  created_at: '2026-10-01 10:00:00',
  updated_at: '2026-10-01 10:00:00',
  archived: false,
}

const version: DatasetVersion = {
  id: 'v1',
  dataset_id: 'd1',
  version_num: 1,
  status: 'ready',
  row_count: 1200,
  file_path: 'datasets/d1/v1/data.parquet',
  error_message: null,
  created_at: '2026-10-01 10:00:00',
  ready_at: '2026-10-01 10:00:00',
}

const usage: DatasetUsage = {
  dataset_id: 'd1',
  reference_count: 0,
  referenced_by_projects: [],
  referenced_by_project_names: [],
  has_versions: true,
  version_count: 1,
  ready_version_count: 1,
  has_import_jobs: false,
  import_job_count: 0,
}

/**
 * 详情页预览表的两列三行：有列头才有列头上那几枚浮层（筛选 / 排序 / ⋯ 列操作），
 * 有分布才有统计信息里的直方图提示 —— `pnpm style:diff` 靠它们采这些浮层的样式。
 */
const fields: DatasetField[] = [
  {
    id: 'f1',
    version_id: 'v1',
    name: '订单号',
    dtype: 'string',
    nullable: false,
    ordinal: 0,
    visible: true,
    // 没设过 → 文本按推断是维度。
    semantic_role: 'auto',
  },
  {
    id: 'f2',
    version_id: 'v1',
    name: '金额',
    dtype: 'decimal',
    nullable: true,
    ordinal: 1,
    visible: true,
    // 明确设成度量（数值列本来就是，但这里走的是"用户说的"那条路）。
    semantic_role: 'measure',
  },
  {
    id: 'f3',
    version_id: 'v1',
    name: '客户编号',
    dtype: 'string',
    nullable: true,
    ordinal: 2,
    visible: true,
    // **文本但设成度量**：`count_distinct(客户编号)` 是真实需求，也是"分组按角色、
    // 不按类型"的证据 —— 按类型它该在维度组。
    semantic_role: 'measure',
  },
  // 2026-11-20：多维度 / 多度量要有够用的候选（行里叠两个、值里放两个）
  {
    id: 'f4',
    version_id: 'v1',
    name: '大区',
    dtype: 'string',
    nullable: true,
    ordinal: 3,
    visible: true,
    semantic_role: 'auto',
  },
  {
    id: 'f5',
    version_id: 'v1',
    name: '渠道',
    dtype: 'string',
    nullable: true,
    ordinal: 4,
    visible: true,
    semantic_role: 'auto',
  },
  {
    id: 'f6',
    version_id: 'v1',
    name: '毛利',
    dtype: 'decimal',
    nullable: true,
    ordinal: 5,
    visible: true,
    semantic_role: 'measure',
  },
  // 长字段名（真实数据集常见：`大盘GMV(目的地)_Total` 这种）—— 钉"chip 不许把侧栏撑破"
  {
    id: 'f7',
    version_id: 'v1',
    name: '大盘GMV(目的地)_Total',
    dtype: 'decimal',
    nullable: true,
    ordinal: 6,
    visible: true,
    semantic_role: 'measure',
  },
]

const preview: DataPreview = {
  fields: [
    { name: '订单号', dtype: 'string', nullable: false },
    { name: '金额', dtype: 'decimal', nullable: true },
  ],
  rows: [
    { 订单号: 'A001', 金额: 120.5 },
    { 订单号: 'A002', 金额: 88 },
    { 订单号: 'A003', 金额: null },
  ],
  total_rows: 3,
}

const fieldProfile = (name: string, dtype: string): FieldProfile => ({
  name,
  dtype,
  null_count: 0,
  null_ratio: 0,
  unique_count: 3,
  min: null,
  max: null,
  top_values: [],
  max_len: null,
  min_len: null,
  avg_len: null,
  mean: null,
  median: null,
  stddev: null,
  q1: null,
  q3: null,
  sum: null,
  histogram: null,
  bool_true_count: null,
  bool_false_count: null,
})

const profile: VersionProfile = {
  version_id: 'v1',
  row_count: 3,
  field_count: 2,
  fields: [
    { ...fieldProfile('订单号', 'string'), max_len: 4, min_len: 4, avg_len: 4 },
    {
      ...fieldProfile('金额', 'decimal'),
      null_count: 1,
      null_ratio: 1 / 3,
      unique_count: 2,
      min: '88',
      max: '120.5',
      mean: 104.25,
      median: 104.25,
      sum: 208.5,
      histogram: [
        { from: '88', to: '104.25', count: 1 },
        { from: '104.25', to: '120.5', count: 1 },
      ],
    },
  ],
  quality: [],
}

/**
 * 侧栏里的那段会话（用户 2026-11-06 报"行内两枚按钮点不动"）。
 *
 * 只在**按项目查**（`agent_sessions_list({ project_id })`）时返回：全局列表得保持空，
 * 否则启动时 `agentStore.init` 会自动恢复最近那段、`/chat` 的空态就采不到了。
 */
const sidebarSession: AgentSession = {
  id: 'sb-1',
  project_id: 'p1',
  title: '侧栏里的会话',
  created_at: 1_790_000_000,
  updated_at: 1_790_000_060,
  message_count: 2,
  status: 'done',
  last_run_at: 1_790_000_060,
  last_duration_ms: 1200,
  last_tokens: 380,
  model: null,
  thinking_level: null,
  pinned: false,
  archived: false,
}

/** 置顶标记（`agent_session_set_pinned` 写、`agent_sessions_list` 读）。 */
const pinnedSessionIds = new Set<string>()

/** 归档标记（`agent_session_set_archived` 写、`agent_sessions_list` 读）。 */
const archivedSessionIds = new Set<string>()

/**
 * 一段已结束的对话（`/chat/s1`）：一问一答，答的那条带 usage —— 轮末的「用量」药丸和它的
 * 明细浮层、消息操作的悬停说明都靠它出来。消息是 pi 的 `AgentMessage` 原样 JSON（见 agentSessionApi）。
 * 只能按 id 打开，不进会话列表（见下面 `agent_sessions_list` 那条）。
 */
const agentSession: AgentSession = {
  id: 's1',
  project_id: null,
  title: '订单金额分布',
  created_at: 1_790_000_000,
  updated_at: 1_790_000_060,
  message_count: 2,
  status: 'done',
  last_run_at: 1_790_000_060,
  last_duration_ms: 4200,
  last_tokens: 15_300,
  model: null,
  thinking_level: null,
}

const agentMessages = [
  {
    role: 'user',
    content: [{ type: 'text', text: '订单金额的分布怎么样？' }],
    timestamp: 1_790_000_000_000,
  },
  {
    role: 'assistant',
    content: [{ type: 'text', text: '金额集中在 88 – 120.5 之间，有 1 条为空。' }],
    api: 'anthropic-messages',
    provider: 'anthropic',
    model: 'claude-sonnet-5',
    usage: {
      input: 1200,
      output: 300,
      cacheRead: 13_800,
      cacheWrite: 0,
      totalTokens: 15_300,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp: 1_790_000_004_000,
  },
]

/**
 * 画布页（`/projects/:id/canvas/:pageId`）返回的整页版面。
 * 字段走 **wire 口径（snake_case）** —— `pageLayoutApi.get` 负责映射成 camelCase，
 * 这里若写成 camelCase，正好会掩盖那层映射的 bug。
 */
const canvasPage = {
  id: 'pg1',
  project_id: 'p1',
  name: '测试页面',
  created_at: '2026-10-01 10:00:00',
  updated_at: '2026-10-01 10:00:00',
  background: 'white',
  width: 1440,
  height: 900,
  layout: 'free',
  grid_visible: true,
  grid_style: 'dots',
  grid_size: 8,
  snap: true,
  guides: true,
  rulers: false,
  columns: 12,
  margin: 24,
  margin_top: 24,
  margin_right: 24,
  margin_bottom: 24,
  margin_left: 24,
  gutter: 16,
  row_height: 16,
  user_guides: [],
}

/** 只覆盖**启动路径**要用的命令；新增的启动命令会落进 `__e2eUnmocked`。 */
let localProfile = { name: 'e2e', is_default: true }

const FIXTURES: Record<string, (args?: Record<string, unknown>) => unknown> = {
  list_projects: () => [project],
  list_all_datasets: () => [summary],
  list_datasets: () => [summary],
  get_dataset: () => detail,
  list_dataset_versions: () => [version],
  dataset_usage: () => usage,
  get_dataset_source_detail: () => null,
  list_pages: () => [canvasPage],
  get_page_layout: () => ({ page: canvasPage, nodes: [] }),
  save_page_layout: () => ({ page: canvasPage, nodes: [] }),
  list_agent_sessions: () => [],
  // 全局列表故意是空的（启动会恢复最近一段）；**按项目查**才给一条，用来测侧栏会话行
  // 注意**每次返回新对象**：直接回同一个引用，React Query 的结构共享会认为没变、不通知观察者，
  // 用例就会看到"点了置顶界面没动"（其实是 mock 的问题）。置顶标记由 `agent_session_set_pinned` 写。
  agent_sessions_list: (args?: Record<string, unknown>) =>
    args?.['project_id']
      ? [
          {
            ...sidebarSession,
            pinned: pinnedSessionIds.has(sidebarSession.id),
            archived: archivedSessionIds.has(sidebarSession.id),
          },
        ]
      : [],
  // 侧栏偏好（折叠 / 置顶 / 排序）：读写都给默认值，写回原样返回
  sidebar_prefs_get: () => ({
    order_by: 'updated',
    project_order: [],
    session_order: {},
    collapsed_projects: [],
    pinned_projects: [],
  }),
  sidebar_prefs_set: (args?: Record<string, unknown>) => args?.['prefs'] ?? null,
  // 会话行 ⋯ 菜单 / 置顶按钮用的命令。
  // `agent_session_set_pinned` **真的记住标记**：点完按钮行会重新拉一次列表，
  // 用例才能断言到"界面跟着变了"（用户报的就是"点了没反应"）。
  agent_session_set_pinned: (args?: Record<string, unknown>) => {
    const id = String(args?.['session_id'] ?? '')
    if (args?.['pinned'] === true) pinnedSessionIds.add(id)
    else pinnedSessionIds.delete(id)
    return true
  },
  // 归档同样要真的记住：侧栏默认隐藏已归档，点完这一行应当从列表里消失
  agent_session_set_archived: (args?: Record<string, unknown>) => {
    const id = String(args?.['session_id'] ?? '')
    if (args?.['archived'] === true) archivedSessionIds.add(id)
    else archivedSessionIds.delete(id)
    return true
  },
  agent_session_reveal: () => true,
  // 设置 → 统计与凭证：运行账本给三条（成功 / 失败 / 取消各一），页面才画得出
  // 模型条与「最近运行」。会话全局列表仍保持空（见上面那条注释）。
  // 设置 → 统计与凭证：Token 活动读的是**助手消息**里的 usage（不是运行账本）。
  // 三条落在不同日期，daily 视图才会出现 1/2/4 档的对比。
  agent_token_activity: () => [
    { at: 1_790_000_060, tokens: 15_300 },
    { at: 1_789_900_000, tokens: 800 },
    { at: 1_789_800_000, tokens: 120 },
  ],
  agent_runs_list: () => [
    {
      id: 3,
      session_id: 's1',
      status: 'done',
      started_at: 1_790_000_000,
      ended_at: 1_790_000_060,
      duration_ms: 4200,
      tokens: 15_300,
      model: 'claude-sonnet-5',
      error: null,
    },
    {
      id: 2,
      session_id: 's1',
      status: 'failed',
      started_at: 1_789_999_000,
      ended_at: 1_789_999_900,
      duration_ms: 900,
      tokens: 800,
      model: 'gpt-5',
      error: 'timeout',
    },
    {
      id: 1,
      session_id: 's1',
      status: 'cancelled',
      started_at: 1_789_998_000,
      ended_at: 1_789_998_300,
      duration_ms: 300,
      tokens: 120,
      model: 'gpt-5',
      error: null,
    },
  ],
  agent_session_fork: () => null,
  // 按 id 回各自那段：`sb-1` 属于项目 p1（侧栏 / 产物栏那条链路的用例要用），
  // 其余（`/chat/s1`）是 history 那条全局会话。
  agent_session_load: (args?: Record<string, unknown>) =>
    args?.['session_id'] === sidebarSession.id
      ? {
          session: { ...sidebarSession, pinned: pinnedSessionIds.has(sidebarSession.id) },
          messages: agentMessages,
        }
      : { session: agentSession, messages: agentMessages },
  // 设置 → 模型 API：一个用户自建的 OpenAI 兼容端点（本地服务，不带 key）
  ai_endpoints_list: () => [
    {
      id: 'ep-local',
      label: '本地 Ollama',
      base_url: 'http://localhost:11434/v1',
      protocol: 'openai',
      default_model: 'qwen3:8b',
      secret_account: 'ai:endpoint:ep-local',
      created_at: 1,
      last_used_at: null,
      has_token: false,
    },
  ],
  ai_endpoint_models: () => [{ id: 'qwen3:8b', name: 'qwen3:8b' }],
  // 设置 → 数据接入（OS-04b）：一条 PostgreSQL、一条要 OAuth 的 MCP
  data_connections_list: () => [
    {
      id: 'conn-pg',
      label: '订单库',
      config: {
        kind: 'postgres',
        host: 'db.internal',
        port: 5432,
        database: 'shop',
        user: 'readonly',
        tls: 'prefer',
      },
      summary: 'readonly@db.internal:5432/shop',
      has_secret: true,
      created_at: 1,
      last_used_at: null,
    },
    {
      id: 'conn-mcp',
      label: '数仓',
      config: {
        kind: 'mcp',
        url: 'https://mcp.example.com/mcp',
        auth: 'oauth',
        tool: 'run_sql',
        sql_arg: 'sql',
        oauth: {
          authorize_url: 'https://idp.example.com/a',
          token_url: 'https://idp.example.com/t',
          client_id: 'eidon',
        },
      },
      summary: 'https://mcp.example.com/mcp · run_sql',
      has_secret: false,
      created_at: 2,
      last_used_at: null,
    },
    {
      id: 'conn-http',
      label: '订单接口',
      config: {
        kind: 'http',
        base_url: 'https://api.example.com/v1',
        auth: 'header',
        header_name: 'X-Api-Key',
        basic_user: null,
        oauth: null,
      },
      summary: 'https://api.example.com/v1',
      has_secret: true,
      created_at: 3,
      last_used_at: null,
    },
  ],
  data_connection_test: () => ({ ok: true, message: '已连接 PostgreSQL' }),
  // 图标（S3）：选图片回一张 1×1 的 PNG；设什么就回什么（自动 = null）
  icon_pick_image: () => ({
    staged: '00000000-0000-4000-8000-000000000001.png',
    data_url:
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  }),
  icon_set: (args) => {
    const choice = (args?.['choice'] ?? { kind: 'auto' }) as { kind: string } & Record<
      string,
      unknown
    >
    if (choice.kind === 'auto') return null
    if (choice.kind === 'image') return { kind: 'image', data_url: 'data:image/png;base64,' }
    return choice
  },
  // HTTP API 导入：预览回第一页（请求是 JSON 描述，记录路径错了就报错，和后端同一口径）
  data_connection_preview: (args) => {
    const raw = String(args?.['sql'] ?? '')
    let spec: { records_path?: string } = {}
    try {
      spec = JSON.parse(raw) as { records_path?: string }
    } catch {
      /* SQL 连接：给一份通用的表 */
    }
    if (spec.records_path !== undefined && spec.records_path !== 'data.items') {
      throw new Error(`响应里找不到记录路径「${spec.records_path}」`)
    }
    return {
      columns: ['id', 'customer.name', 'amount'],
      rows: [
        ['1', '林', '120'],
        ['2', '陈', '88'],
      ],
      truncated: false,
    }
  },
  secret_storage_status: () => 'system',
  // 本机资料（OS-05）：侧栏与设置「账户」读它；改名回写这一份。
  local_profile_get: () => localProfile,
  local_profile_set: (args) => {
    const name = String(args?.['name'] ?? '').trim()
    localProfile = name ? { name, is_default: false } : { name: 'e2e', is_default: true }
    return localProfile
  },
  // 详情页的附属信息：冒烟只需要"它们被问了、且有合理空值"，不需要真数据。
  list_all_import_jobs: () => [],
  list_version_fields: () => fields,
  set_dataset_field_semantic_role: (args: { field_id: string; role: string }) => ({
    ...fields[0],
    id: args.field_id,
    semantic_role: args.role,
  }),
  // 图表组件取数：**按 plan 回列**（2026-11-20 起通道可多个）——
  // 输出列顺序与后端一致：行维度... + 列维度... + 指标...，前端据此画分类 / 系列。
  run_chart_query: (args: {
    plan?: {
      dimensions?: string[]
      measures?: { field: string; agg: string }[]
      rank?: { partition_by?: string[]; limit?: number } | null
    }
  }) => {
    const dims = args?.plan?.dimensions?.length ? args.plan.dimensions : ['分类']
    const measures = args?.plan?.measures?.length
      ? args.plan.measures
      : [{ field: '金额', agg: 'sum' }]
    // Top N：mock 里把行数按「每组前 N」裁一下，让画布能看出"行变少了"
    const rank = args?.plan?.rank
    const limit = rank?.limit ?? null
    const samples = [
      ['华东', '上海', '线上'],
      ['华北', '北京', '线下'],
      ['华南', '广州', '线上'],
      ['华东', '杭州', '线下'],
    ]
    let rows = samples.map((s, i) => [
      ...dims.map((_, di) => s[di % s.length]!),
      ...measures.map((_, mi) => 12_400 + i * 900 + mi * 2_600),
    ])
    if (limit) {
      const groups = new Map<string, string[]>()
      for (const r of rows) {
        const key = rank?.partition_by?.length ? String(r[0]) : '__all__'
        groups.set(key, [...(groups.get(key) ?? []), r])
      }
      rows = [...groups.values()].flatMap((list) => list.slice(0, limit))
    }
    return {
      data: {
        version_id: 'v1',
        columns: [
          ...dims.map((d) => ({ name: d, kind: { dimension: null } })),
          ...measures.map((m) => ({ name: `${m.agg}_${m.field}`, kind: { measure: m.agg } })),
        ],
        rows,
        run: { status: 'ok', row_count: rows.length, elapsed_ms: 8, truncated: false },
        quality: [],
      },
      issues: [],
    }
  },
  preview_version_data: () => preview,
  profile_version: () => profile,
  // 设置 → 工作区：只在 `/settings` 挂载时问一次。路径是假的，用例只关心
  // "启动 / 设置路径上没有未 mock 的命令"。
  workspace_current: () => ({
    schema_version: 1,
    id: 'ws-e2e',
    name: '测试工作区',
    created_at: 1,
    root: '/tmp/eidon-e2e',
    db_path: '/tmp/eidon-e2e/.eidon/workspace.db',
    projects_dir: '/tmp/eidon-e2e/projects',
    datasets_dir: '/tmp/eidon-e2e/datasets',
    sql_dir: '/tmp/eidon-e2e/sql',
  }),
  workspace_recent: () => {
    // `?recent=missing`：给一条失效记录，用来测"标灰 + 移除"。
    // 移除后记一个 sessionStorage 标记，重拉时就不再给（否则行会"删不掉"）。
    const forgotten =
      typeof window !== 'undefined' && window.sessionStorage.getItem('e2e-forgotten') === '1'
    if (
      !forgotten &&
      typeof window !== 'undefined' &&
      window.location.search.includes('recent=missing')
    ) {
      return [{ root: '/tmp/eidon-gone', name: '搬走的工作区', last_opened_at: 1, exists: false }]
    }
    return []
  },
  // 工作区自检：默认干净；`?health=broken` 给一条问题（启动 toast 与设置面板都靠它）。
  workspace_health: () => {
    const broken = typeof window !== 'undefined' && window.location.search.includes('health=broken')
    return {
      root: '/tmp/eidon-e2e',
      name: '测试工作区',
      schema_version: 1,
      projects: 1,
      pages: 1,
      versions: 1,
      sessions: 1,
      datasets: 1,
      issues: broken
        ? [
            {
              kind: 'page',
              path: '/tmp/eidon-e2e/projects/p1/pages/坏页.page.json',
              message: '页面文件无法解析（e2e）',
            },
          ]
        : [],
      issues_truncated: false,
      checked_at: Math.floor(Date.now() / 1000),
    }
  },
  // 切换前置检查：默认没有任务；`?running=1` 用来测"会中断"那句警告。
  workspace_preflight: () => {
    const running = typeof window !== 'undefined' && window.location.search.includes('running=1')
    return running
      ? { import_jobs: 2, downloads: 1, agent_streams: 1 }
      : { import_jobs: 0, downloads: 0, agent_streams: 0 }
  },
  workspace_rename: (args?: Record<string, unknown>) => ({
    schema_version: 1,
    id: 'ws-e2e',
    name: String(args?.['name'] ?? '测试工作区'),
    created_at: 1,
    root: '/tmp/eidon-e2e',
    db_path: '/tmp/eidon-e2e/.eidon/workspace.db',
    projects_dir: '/tmp/eidon-e2e/projects',
    datasets_dir: '/tmp/eidon-e2e/datasets',
    sql_dir: '/tmp/eidon-e2e/sql',
  }),
  workspace_repair: () => 3,
  workspace_forget: () => {
    if (typeof window !== 'undefined') window.sessionStorage.setItem('e2e-forgotten', '1')
    return true
  },
  workspace_open: () => ({
    workspace: {
      schema_version: 1,
      id: 'ws-other',
      name: '另一个工作区',
      created_at: 1,
      root: '/tmp/eidon-e2e-2',
      db_path: '/tmp/eidon-e2e-2/.eidon/workspace.db',
      projects_dir: '/tmp/eidon-e2e-2/projects',
      datasets_dir: '/tmp/eidon-e2e-2/datasets',
      sql_dir: '/tmp/eidon-e2e-2/sql',
    },
    restart_scheduled: true,
  }),
  workspace_create: () => ({
    workspace: {
      schema_version: 1,
      id: 'ws-new',
      name: '新工作区',
      created_at: 1,
      root: '/tmp/eidon-e2e-new',
      db_path: '/tmp/eidon-e2e-new/.eidon/workspace.db',
      projects_dir: '/tmp/eidon-e2e-new/projects',
      datasets_dir: '/tmp/eidon-e2e-new/datasets',
      sql_dir: '/tmp/eidon-e2e-new/sql',
    },
    restart_scheduled: true,
  }),
  // 系统文件夹选择器（Tauri dialog 插件走 IPC，不是浏览器原生 input）。
  'plugin:dialog|open': () => '/tmp/eidon-e2e-2',
  // 回收站：一条项目条目；恢复 / 彻底删除只回成功，UI 负责刷新。
  // `?trash=empty` 回空列表（用来核对"回收站是空的"那一版排版）。
  trash_list: () =>
    window.location.search.includes('trash=empty')
      ? []
      : [
          {
            id: 'tr-e2e',
            kind: 'project',
            name: '旧项目',
            deleted_at: Math.floor(Date.now() / 1000) - 3600,
            origin: '/tmp/eidon-e2e/projects/旧项目--deadbeef',
            project_id: 'p-old',
            project_name: '旧项目',
          },
        ],
  trash_restore: () => ({
    kind: 'project',
    name: '旧项目',
    project_id: 'p-old',
    dropped_dataset_ids: [],
  }),
  trash_purge: () => true,
  trash_empty: () => 1,
}

declare global {
  interface Window {
    __e2eUnmocked?: string[]
  }
}

/**
 * 插件的 fixture（OS-06）：经别名 `@eidon/e2e-fixtures` 引入 —— 内部版指 `connectors-internal/e2e/fixtures.ts`，
 * 公开版指 `e2e/mocks/no-plugin-fixtures.ts`（空表）。插件那份拿到内核这份，可以包一层（例如在端点列表后面追加）。
 */
const ALL: Record<string, (args?: Record<string, unknown>) => unknown> = {
  ...FIXTURES,
  ...pluginFixtures(FIXTURES),
}

/** `?demo=1`：截图用的演示数据（只换显示内容，见 `demo-fixtures.ts`）。 */
const DEMO = demoFixtures(ALL)

export async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const handler = (demoMode() ? DEMO[command] : undefined) ?? ALL[command]
  if (handler) return handler(args) as T

  if (typeof window !== 'undefined') {
    window.__e2eUnmocked = [...new Set([...(window.__e2eUnmocked ?? []), command])]
  }
  // 列表类命令给空数组（否则页面会因为没有 `length` 直接炸），其余给 null。
  if (/^list_|_list$|^agent_.*_list$/.test(command)) return [] as unknown as T
  return null as unknown as T
}
