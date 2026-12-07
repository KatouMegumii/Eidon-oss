/**
 * 截图用的演示数据（`?demo=1`）：只换显示内容，e2e 用例不带这个参数，读到的仍是原来那份 fixture。
 *
 * 为什么单独一份：e2e 的 fixture 刻意很小（3 行、"测试项目"），断言依赖它；README 的截图要像真数据。
 * 两边各管各的，互不牵连。
 */
import type { DataPreview, FieldProfile, VersionProfile } from '../../src/lib/fileIngestApi'

type Fixture = (args?: Record<string, unknown>) => unknown

export const demoMode = () =>
  typeof window !== 'undefined' && window.location.search.includes('demo=1')

const CITIES = ['上海', '杭州', '南京', '苏州', '宁波', '合肥']
const CHANNELS = ['门店', '小程序', '外卖平台', '电商']
const CATEGORIES = ['咖啡', '茶饮', '烘焙', '轻食']
const ROW_COUNT = 12_480

/** 确定性的伪随机：同一个序号永远是同一行，截图可复现。 */
function rand(seed: number): number {
  const x = Math.sin(seed * 9301 + 49297) * 233280
  return x - Math.floor(x)
}

function row(i: number) {
  const qty = 1 + Math.floor(rand(i) * 4)
  const unit = [28, 32, 18, 26][i % 4] + Math.floor(rand(i + 7) * 10)
  const amount = qty * unit
  const day = 1 + (i % 28)
  return {
    订单号: `SO2611${String(20_481 + i).padStart(6, '0')}`,
    下单日期: `2026-11-${String(day).padStart(2, '0')}`,
    城市: CITIES[Math.floor(rand(i + 3) * CITIES.length)],
    渠道: CHANNELS[Math.floor(rand(i + 5) * CHANNELS.length)],
    品类: CATEGORIES[i % CATEGORIES.length],
    件数: qty,
    金额: amount,
    毛利: Math.round(amount * (0.42 + rand(i + 11) * 0.2) * 100) / 100,
  }
}

const FIELD_DEFS: [string, string, 'auto' | 'measure'][] = [
  ['下单日期', 'date', 'auto'],
  ['城市', 'string', 'auto'],
  ['金额', 'decimal', 'measure'],
  ['毛利', 'decimal', 'measure'],
  ['渠道', 'string', 'auto'],
  ['品类', 'string', 'auto'],
  ['件数', 'integer', 'measure'],
  ['订单号', 'string', 'auto'],
]

const fields = FIELD_DEFS.map(([name, dtype, role], ordinal) => ({
  id: `df${ordinal}`,
  version_id: 'v1',
  name,
  dtype,
  nullable: false,
  ordinal,
  visible: true,
  semantic_role: role,
}))

function preview(args?: Record<string, unknown>): DataPreview {
  const opts = (args?.['opts'] ?? args ?? {}) as { offset?: number; limit?: number }
  const offset = Number(opts.offset ?? 0)
  const limit = Math.min(Number(opts.limit ?? 100), 100)
  return {
    fields: FIELD_DEFS.map(([name, dtype]) => ({ name, dtype, nullable: false })),
    rows: Array.from({ length: limit }, (_, k) => row(offset + k)),
    total_rows: ROW_COUNT,
  }
}

const base = (name: string, dtype: string): FieldProfile => ({
  name,
  dtype,
  null_count: 0,
  null_ratio: 0,
  unique_count: 0,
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

function top(values: string[], total: number) {
  const weights = values.map((_, i) => values.length - i + 2)
  const sum = weights.reduce((a, b) => a + b, 0)
  return values.map((value, i) => ({ value, count: Math.round((weights[i] / sum) * total) }))
}

function histogram(from: number, step: number, counts: number[]) {
  return counts.map((count, i) => ({
    from: String(from + i * step),
    to: String(from + (i + 1) * step),
    count,
  }))
}

const profile: VersionProfile = {
  version_id: 'v1',
  row_count: ROW_COUNT,
  field_count: FIELD_DEFS.length,
  quality: [],
  fields: [
    { ...base('订单号', 'string'), unique_count: ROW_COUNT, max_len: 14, min_len: 14, avg_len: 14 },
    { ...base('下单日期', 'date'), unique_count: 30, min: '2026-11-01', max: '2026-11-30' },
    { ...base('城市', 'string'), unique_count: CITIES.length, top_values: top(CITIES, ROW_COUNT) },
    {
      ...base('渠道', 'string'),
      unique_count: CHANNELS.length,
      top_values: top(CHANNELS, ROW_COUNT),
    },
    {
      ...base('品类', 'string'),
      unique_count: CATEGORIES.length,
      top_values: top(CATEGORIES, ROW_COUNT),
    },
    {
      ...base('件数', 'integer'),
      unique_count: 4,
      min: '1',
      max: '4',
      mean: 2.4,
      median: 2,
      histogram: histogram(1, 1, [3900, 4100, 2700, 1780]),
    },
    {
      ...base('金额', 'decimal'),
      unique_count: 812,
      min: '18',
      max: '168',
      mean: 71.6,
      median: 64,
      sum: 893_568,
      histogram: histogram(18, 15, [620, 1580, 2410, 2650, 2120, 1380, 860, 470, 250, 140]),
    },
    {
      ...base('毛利', 'decimal'),
      unique_count: 3920,
      min: '7.6',
      max: '104.2',
      mean: 37.9,
      median: 34.1,
      sum: 472_992,
      histogram: histogram(7, 10, [840, 1920, 2780, 2610, 1900, 1210, 690, 330, 140, 60]),
    },
  ],
}

const project = {
  id: 'p1',
  name: '华东门店经营',
  description: '',
  created_at: '2026-11-01 09:00:00',
  updated_at: '2026-12-01 18:20:00',
  last_opened_at: '2026-12-01 18:20:00',
}

function dataset(id: string, name: string, rows: number, fieldCount: number, kind = 'file') {
  return {
    id,
    name,
    source_kind: kind,
    latest_version_id: id === 'd1' ? 'v1' : `${id}-v1`,
    latest_version_num: id === 'd1' ? 3 : 1,
    latest_status: 'ready',
    import_status: 'completed',
    latest_row_count: rows,
    field_count: fieldCount,
    updated_at: '2026-12-01 18:20:00',
    reference_count: 1,
    referenced_by_project_names: ['华东门店经营'],
  }
}

// ── 页面：一张月度经营看板（标题 + 四张图） ────────────────────────────────

const DIMENSIONS: Record<string, string[]> = {
  城市: CITIES,
  渠道: CHANNELS,
  品类: CATEGORIES,
  下单日期: Array.from({ length: 30 }, (_, i) => `11-${String(i + 1).padStart(2, '0')}`),
}

function chartNode(
  id: string,
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
  props: object,
) {
  return { id, kind: 'analysis', name, x, y, w, h, hidden: false, locked: false, props }
}

function textNode(
  id: string,
  text: string,
  x: number,
  y: number,
  w: number,
  h: number,
  size: number,
  weight: number,
) {
  return {
    id,
    kind: 'text',
    name: text,
    x,
    y,
    w,
    h,
    hidden: false,
    locked: false,
    props: { text, size, weight, color: '#1d2532', align: 'left' },
  }
}

const sum = (field: string) => [{ field, agg: 'sum' }]

const pageNodes = [
  textNode('t1', '11 月经营看板 · 华东', 48, 40, 640, 44, 28, 600),
  textNode('t2', '订单 12,480 · 销售额 ¥893,568 · 毛利率 52.9%', 48, 92, 760, 28, 15, 400),
  chartNode('c1', '各城市销售额', 48, 148, 656, 340, {
    dataset_id: 'd1',
    version_id: null,
    mark: 'bar',
    rows: ['城市'],
    values: sum('金额'),
  }),
  chartNode('c2', '每日销售额', 736, 148, 656, 340, {
    dataset_id: 'd1',
    version_id: null,
    mark: 'area',
    rows: ['下单日期'],
    values: sum('金额'),
  }),
  chartNode('c3', '渠道占比', 48, 512, 420, 340, {
    dataset_id: 'd1',
    version_id: null,
    mark: 'pie',
    rows: ['渠道'],
    values: sum('金额'),
  }),
  chartNode('c4', '品类明细', 500, 512, 892, 340, {
    dataset_id: 'd1',
    version_id: null,
    mark: 'table',
    rows: ['品类'],
    values: [...sum('金额'), ...sum('毛利'), ...sum('件数')],
  }),
]

function chartQuery(args?: Record<string, unknown>) {
  const plan = (args?.['plan'] ?? {}) as {
    dimensions?: string[]
    measures?: { field: string; agg: string }[]
  }
  const dims = plan.dimensions?.length ? plan.dimensions : ['城市']
  const measures = plan.measures?.length ? plan.measures : [{ field: '金额', agg: 'sum' }]
  const keys = DIMENSIONS[dims[0]] ?? CITIES
  // 与对话里那张表同一组数（上海最高、合肥最低），截图前后对得上
  const FIXED: Record<string, number> = {
    上海: 214_300,
    杭州: 187_650,
    南京: 160_820,
    苏州: 132_410,
    宁波: 108_960,
    合肥: 89_428,
    门店: 294_880,
    小程序: 250_200,
    外卖平台: 196_585,
    电商: 151_903,
    咖啡: 312_750,
    茶饮: 241_265,
    烘焙: 178_710,
    轻食: 160_843,
  }
  const scale: Record<string, number> = { 金额: 1, 毛利: 0.529, 件数: 0.0349 }
  const rows = keys.map((k, i) => [
    k,
    ...dims.slice(1).map(() => ''),
    ...measures.map((m) => {
      const base = FIXED[k] ?? 26_000 + Math.round(rand(i) * 9_000) + i * 220
      return Math.round(base * (scale[m.field] ?? 1))
    }),
  ])
  return {
    data: {
      version_id: 'v1',
      columns: [
        ...dims.map((d) => ({ name: d, kind: { dimension: null } })),
        ...measures.map((m) => ({ name: `${m.agg}_${m.field}`, kind: { measure: m.agg } })),
      ],
      rows,
      run: { status: 'ok', row_count: rows.length, elapsed_ms: 12, truncated: false },
      quality: [],
    },
    issues: [],
  }
}

// ── 对话：一段读完数据再改页面的对话 ──────────────────────────────────────

const now = Math.floor(Date.now() / 1000)

const chatSession = {
  id: 's1',
  project_id: 'p1',
  title: '华东区复购率分析',
  created_at: now - 3700,
  updated_at: now - 3600,
  message_count: 16,
  status: 'done',
  last_run_at: now - 3600,
  last_duration_ms: 8400,
  last_tokens: 21_600,
  model: 'qwen3:8b',
  thinking_level: null,
  pinned: false,
  archived: false,
}

const usage = (input: number, output: number) => ({
  input,
  output,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: input + output,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
})

const t = (offset: number) => (now - offset) * 1000

const assistant = (offset: number, content: object[], stopReason = 'toolUse', u = usage(0, 0)) => ({
  role: 'assistant',
  content,
  api: 'openai-completions',
  provider: 'openai',
  model: 'qwen3:8b',
  usage: u,
  stopReason,
  timestamp: t(offset),
})

const call = (id: string, name: string, args: object) => ({
  type: 'toolCall',
  id,
  name,
  arguments: args,
})

const DURATIONS: Record<string, number> = {
  c1: 12,
  c2: 18_400,
  c3: 46,
  c4: 312,
  c5: 9,
  c6: 58,
  c7: 734,
  c8: 11,
}

const result = (id: string, name: string, text: string, offset: number, details?: object) => ({
  role: 'toolResult',
  toolCallId: id,
  toolName: name,
  content: [{ type: 'text', text }],
  details,
  isError: false,
  durationMs: DURATIONS[id] ?? 120,
  timestamp: t(offset),
})

const todos = (done: number) => [
  { content: '确认数据集与销售额口径', status: done > 0 ? 'completed' : 'in_progress' },
  {
    content: '按城市汇总销售额与毛利率',
    status: done > 1 ? 'completed' : done === 1 ? 'in_progress' : 'pending',
  },
  { content: '在看板上加一张条形图', status: done > 2 ? 'completed' : 'pending' },
]

const question = {
  id: 'q1',
  header: '口径',
  question: '销售额按哪个口径算？',
  options: [
    { label: '实付金额', description: '「金额」字段，已扣优惠' },
    { label: '含毛利', description: '同时给出毛利与毛利率' },
  ],
  multiSelect: false,
}

const SQL =
  'SELECT 城市, SUM(金额) AS 销售额, ROUND(SUM(毛利) / SUM(金额) * 100, 1) AS 毛利率\n' +
  'FROM 订单明细\nGROUP BY 城市\nORDER BY 销售额 DESC'

const chatMessages = [
  {
    role: 'user',
    content: [{ type: 'text', text: '11 月哪个城市卖得最好？毛利率有没有明显差别？' }],
    timestamp: t(3700),
  },
  assistant(3690, [
    { type: 'text', text: '先定一下计划和口径。' },
    call('c1', 'todo_write', { todos: todos(0) }),
    call('c2', 'ask_user_question', { questions: [question] }),
  ]),
  result('c1', 'todo_write', '已更新清单', 3689, { todos: todos(0) }),
  result('c2', 'ask_user_question', '用户选择：含毛利', 3670, {
    questions: [question],
    answers: [{ questionId: 'q1', selected: ['含毛利'] }],
  }),
  assistant(3668, [
    call('c3', 'get_dataset_fields', { dataset_id: 'd1' }),
    call('c4', 'run_readonly_sql', { sql: SQL, datasets: ['d1'] }),
    call('c5', 'todo_write', { todos: todos(2) }),
  ]),
  result(
    'c3',
    'get_dataset_fields',
    '8 个字段：下单日期、城市、金额、毛利、渠道、品类、件数、订单号',
    3667,
  ),
  result('c4', 'run_readonly_sql', '6 行', 3664),
  result('c5', 'todo_write', '已更新清单', 3663, { todos: todos(2) }),
  assistant(
    3660,
    [
      {
        type: 'text',
        text:
          '按「订单明细」v3 汇总（12,480 单）：\n\n' +
          '| 城市 | 销售额 | 毛利率 |\n| --- | ---: | ---: |\n' +
          '| 上海 | ¥214,300 | 54.1% |\n| 杭州 | ¥187,650 | 53.2% |\n| 南京 | ¥160,820 | 52.6% |\n' +
          '| 苏州 | ¥132,410 | 52.0% |\n| 宁波 | ¥108,960 | 51.4% |\n| 合肥 | ¥89,428 | 50.8% |\n\n' +
          '上海最高，比合肥多 1.4 倍；毛利率差距不大，最高和最低只差 3.3 个百分点。',
      },
    ],
    'stop',
    usage(9_800, 420),
  ),
  {
    role: 'user',
    content: [{ type: 'text', text: '在看板上加一张各城市销售额的条形图。' }],
    timestamp: t(3640),
  },
  assistant(3630, [
    call('c6', 'read_page', { page_id: 'pg1' }),
    call('c7', 'create_chart', {
      page_id: 'pg1',
      name: '各城市销售额',
      dataset_id: 'd1',
      mark: 'bar',
      rows: ['城市'],
      values: [{ field: '金额', agg: 'sum' }],
    }),
    call('c8', 'todo_write', { todos: todos(3) }),
  ]),
  result('c6', 'read_page', '「月度经营看板」5 个组件', 3629),
  result('c7', 'create_chart', '已添加「各城市销售额」', 3612),
  result('c8', 'todo_write', '已更新清单', 3611, { todos: todos(3) }),
  assistant(
    3600,
    [
      {
        type: 'text',
        text: '已在「11 月经营看板 · 华东」左上加了「各城市销售额」条形图，数据跟随「订单明细」最新版本。',
      },
    ],
    'stop',
    usage(11_200, 180),
  ),
]

// ── 数据连接：四种内核连接器各一条（地址都是本机 / 示例域名） ─────────────────

const server = (kind: string, user: string, port: number, database: string) => ({
  kind,
  host: 'localhost',
  port,
  database,
  user,
  tls: 'prefer',
})

const connections = (core: Record<string, Fixture>) => {
  const mcp = ((core['data_connections_list']?.() as { id: string }[]) ?? []).find(
    (c) => c.id === 'conn-mcp',
  )
  return [
    {
      id: 'conn-pg',
      label: '订单库',
      config: server('postgres', 'readonly', 5432, 'shop'),
      summary: 'readonly@localhost:5432/shop',
      has_secret: true,
      created_at: 1,
      last_used_at: null,
    },
    {
      id: 'conn-mysql',
      label: '会员库',
      config: server('mysql', 'analyst', 3306, 'crm'),
      summary: 'analyst@localhost:3306/crm',
      has_secret: true,
      created_at: 2,
      last_used_at: null,
    },
    {
      id: 'conn-sqlite',
      label: '门店样例',
      config: { kind: 'sqlite', path: '~/Data/stores.sqlite' },
      summary: '~/Data/stores.sqlite',
      has_secret: false,
      created_at: 3,
      last_used_at: null,
    },
    ...(mcp ? [{ ...mcp, label: '数仓' }] : []),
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
      created_at: 4,
      last_used_at: null,
    },
    {
      // 浏览器登录（S6）：会话在内存里，演示里显示「已登录」
      id: 'conn-bi',
      label: '经营报表',
      config: {
        kind: 'http',
        base_url: 'https://bi.example.com/api',
        auth: 'browser',
        login_url: 'https://sso.example.com/login',
        check_path: 'user/current',
        csrf_cookie: null,
        csrf_header: null,
      },
      summary: 'https://bi.example.com/api',
      has_secret: false,
      created_at: 5,
      last_used_at: null,
      session: 'logged_in',
    },
  ]
}

const demoEndpoint = (id: string, label: string, base_url: string, model: string) => ({
  id,
  label,
  base_url,
  protocol: 'openai',
  default_model: model,
  secret_account: `ai:endpoint:${id}`,
  created_at: 2,
  last_used_at: null,
  has_token: true,
  provider: null,
})

function httpPreview() {
  return {
    columns: ['id', 'status', 'amount', 'customer.name', 'customer.city', 'items'],
    rows: Array.from({ length: 8 }, (_, i) => [
      `SO2611${String(20_481 + i).padStart(6, '0')}`,
      'paid',
      String(row(i).金额),
      ['林晨', '周岚', '陈一', '许墨', '王朵', '沈舟', '李想', '赵甜'][i],
      row(i).城市,
      JSON.stringify([{ sku: row(i).品类, qty: row(i).件数 }]),
    ]),
    truncated: false,
  }
}

const STORES = ['静安寺店', '西湖店', '新街口店', '观前街店', '天一广场店', '淮河路店']

function dbPreview() {
  return {
    columns: ['门店', '城市', '订单数', '销售额', '客单价'],
    rows: STORES.map((store, i) => {
      const orders = 2_610 - i * 310
      const amount = [214_300, 187_650, 160_820, 132_410, 108_960, 89_428][i]
      return [store, CITIES[i], String(orders), String(amount), (amount / orders).toFixed(1)]
    }),
    truncated: false,
  }
}

const WS_PATHS = {
  root: '~/Eidon',
  db_path: '~/Eidon/.eidon/workspace.db',
  projects_dir: '~/Eidon/projects',
  datasets_dir: '~/Eidon/datasets',
  sql_dir: '~/Eidon/sql',
}

/** 只覆盖截图那几屏要显示的读命令；其余照旧走内核 fixture。 */
export function demoFixtures(core: Record<string, Fixture>): Record<string, Fixture> {
  return {
    list_projects: () => [project],
    list_all_datasets: () => [
      dataset('d1', '订单明细', ROW_COUNT, FIELD_DEFS.length),
      dataset('d2', '门店清单', 86, 9),
      dataset('d3', '月度销售汇总', 360, 6, 'derived'),
      dataset('d4', '渠道费用', 48, 5),
    ],
    get_dataset: (args) => ({
      ...(core['get_dataset']?.(args) as object),
      name: '订单明细',
      latest_version_num: 3,
      latest_row_count: ROW_COUNT,
    }),
    list_dataset_versions: (args) =>
      ((core['list_dataset_versions']?.(args) as object[]) ?? []).map((v) => ({
        ...v,
        version_num: 3,
        row_count: ROW_COUNT,
      })),
    list_version_fields: () => fields,
    preview_version_data: preview,
    profile_version: () => profile,
    local_profile_get: () => ({ name: '林晨', is_default: false }),
    list_pages: (args) =>
      ((core['list_pages']?.(args) as object[]) ?? []).map((p) => ({
        ...p,
        name: '月度经营看板',
        updated_at: new Date((now - 1800) * 1000).toISOString().replace('T', ' ').slice(0, 19),
      })),
    get_page_layout: (args) => {
      const layout = core['get_page_layout']?.(args) as { page: object }
      return { ...layout, page: { ...layout.page, name: '月度经营看板' }, nodes: pageNodes }
    },
    run_chart_query: chartQuery,
    data_connections_list: () => connections(core),
    // 端点：内核的本地 Ollama（+ 内部版的托管端点）再加两个常见服务，图标按地址认；一个用户自选首字母
    ai_endpoints_list: (args) => [
      ...((core['ai_endpoints_list']?.(args) as object[]) ?? []),
      demoEndpoint('ep-deepseek', 'DeepSeek', 'https://api.deepseek.com', 'deepseek-chat'),
      demoEndpoint('ep-openrouter', 'OpenRouter', 'https://openrouter.ai/api/v1', 'qwen/qwen3-32b'),
      {
        ...demoEndpoint('ep-team', '团队网关', 'https://llm.example.com/v1', 'qwen3-32b'),
        icon: { kind: 'initial', tone: 4 },
      },
    ],
    // HTTP API 的「查询」是请求的 JSON：回一页摊平后的订单（嵌套对象 → `a.b` 列）
    data_connection_preview: (args) =>
      String(args?.['sql'] ?? '')
        .trim()
        .startsWith('{')
        ? httpPreview()
        : dbPreview(),
    agent_session_load: () => ({ session: chatSession, messages: chatMessages }),
    agent_sessions_list: (args) =>
      ((core['agent_sessions_list']?.(args) as object[]) ?? []).map((s) => ({
        ...s,
        id: 's1',
        title: '华东区复购率分析',
        updated_at: now - 3600,
        last_run_at: now - 3600,
      })),
    workspace_current: (args) => ({
      ...(core['workspace_current']?.(args) as object),
      name: '我的工作区',
      ...WS_PATHS,
    }),
    workspace_health: (args) => ({
      ...(core['workspace_health']?.(args) as object),
      root: WS_PATHS.root,
      name: '我的工作区',
      projects: 1,
      pages: 1,
      sessions: 1,
      datasets: 4,
      versions: 6,
    }),
  }
}
