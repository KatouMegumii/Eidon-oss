/**
 * SQL 函数签名目录（离线静态数据，不依赖 monaco、不联网、不拉 schema）。
 * 供签名提示（signature help）使用：按 Eidon 引擎映射到函数方言，查函数 → 参数签名。
 * 与「表/列 schema」无关——这里只描述每个方言的「内置函数」参数形态。
 */

export type FunctionDialect = 'hive' | 'spark' | 'mysql' | 'trino' | 'clickhouse'

export interface SqlFunctionParam {
  name: string
  type?: string
  optional?: boolean
}

export interface SqlFunctionSignature {
  params: SqlFunctionParam[]
  returnType?: string
}

export interface SqlFunctionInfo {
  signatures: SqlFunctionSignature[]
  doc?: string
}

/** Eidon 引擎 → 函数方言（与诊断/格式化各自独立的映射，这里是最贴近真实函数集的方言）。 */
export function functionDialectFor(engine: string): FunctionDialect | null {
  switch (engine) {
    case 'STARROCKS_HIVE':
    case 'HIVE':
      return 'hive'
    case 'SPARK3':
      return 'spark'
    case 'STARROCKS':
    case 'STARROCKS_CLUSTER':
      return 'mysql'
    case 'TRINO':
      return 'trino'
    case 'CLICKHOUSE':
      return 'clickhouse'
    default:
      return null
  }
}

const p = (name: string, type?: string, optional?: boolean): SqlFunctionParam => ({
  name,
  type,
  optional,
})
const sig = (...params: SqlFunctionParam[]): SqlFunctionSignature => ({ params })

// ── 通用函数（多方言基本一致） ──────────────────────────────────────────────
const COMMON: Record<string, SqlFunctionInfo> = {
  sum: { signatures: [sig(p('x'))], doc: '求和' },
  avg: { signatures: [sig(p('x'))], doc: '平均值' },
  min: { signatures: [sig(p('x'))], doc: '最小值' },
  max: { signatures: [sig(p('x'))], doc: '最大值' },
  count: { signatures: [sig(p('x', undefined, true))], doc: '计数' },
  upper: { signatures: [sig(p('str', 'STRING'))], doc: '转大写' },
  lower: { signatures: [sig(p('str', 'STRING'))], doc: '转小写' },
  trim: { signatures: [sig(p('str', 'STRING'))], doc: '去首尾空白' },
  length: { signatures: [sig(p('str', 'STRING'))], doc: '字符串长度' },
  concat: {
    signatures: [sig(p('str1', 'STRING'), p('str2', 'STRING'), p('…', 'STRING', true))],
    doc: '拼接字符串',
  },
  substring: {
    signatures: [sig(p('str', 'STRING'), p('pos', 'INT'), p('len', 'INT', true))],
    doc: '返回子串（1 起下标）',
  },
  substr: {
    signatures: [sig(p('str', 'STRING'), p('pos', 'INT'), p('len', 'INT', true))],
    doc: '返回子串（同 substring）',
  },
  replace: {
    signatures: [sig(p('str', 'STRING'), p('search', 'STRING'), p('repl', 'STRING'))],
    doc: '替换子串',
  },
  split: {
    signatures: [sig(p('str', 'STRING'), p('sep', 'STRING'), p('limit', 'INT', true))],
    doc: '按分隔符切分为数组',
  },
  current_date: { signatures: [sig()], doc: '当前日期' },
  current_timestamp: { signatures: [sig()], doc: '当前时间戳' },
  now: { signatures: [sig()], doc: '当前时间' },
  date_add: { signatures: [sig(p('date', 'DATE'), p('n', 'INT'))], doc: '日期加 n 天' },
  date_sub: { signatures: [sig(p('date', 'DATE'), p('n', 'INT'))], doc: '日期减 n 天' },
  datediff: { signatures: [sig(p('end', 'DATE'), p('start', 'DATE'))], doc: '两日期相差天数' },
  date_format: { signatures: [sig(p('date', 'DATE'), p('fmt', 'STRING'))], doc: '按格式输出日期' },
  to_date: { signatures: [sig(p('str', 'STRING'))], doc: '字符串转日期' },
  from_unixtime: {
    signatures: [sig(p('ts', 'BIGINT'), p('fmt', 'STRING', true))],
    doc: 'unix 时间戳转字符串',
  },
  unix_timestamp: { signatures: [sig(p('date', 'STRING', true))], doc: '转 unix 时间戳' },
  coalesce: {
    signatures: [sig(p('v1'), p('v2'), p('…', undefined, true))],
    doc: '返回第一个非空值',
  },
  ifnull: { signatures: [sig(p('a'), p('b'))], doc: 'a 为空则返回 b' },
  nvl: { signatures: [sig(p('a'), p('b'))], doc: 'a 为空则返回 b' },
  abs: { signatures: [sig(p('x', 'NUMERIC'))], doc: '绝对值' },
  round: { signatures: [sig(p('x', 'NUMERIC'), p('n', 'INT', true))], doc: '四舍五入' },
  floor: { signatures: [sig(p('x', 'NUMERIC'))], doc: '向下取整' },
  ceil: { signatures: [sig(p('x', 'NUMERIC'))], doc: '向上取整' },
  ceiling: { signatures: [sig(p('x', 'NUMERIC'))], doc: '向上取整' },
}

// ── Hive / StarRocks Hive ──────────────────────────────────────────────────
const HIVE: Record<string, SqlFunctionInfo> = {
  ...COMMON,
  get_json_object: {
    signatures: [sig(p('json_str', 'STRING'), p('path', 'STRING'))],
    doc: '从 JSON 字符串按路径取值',
  },
  regexp_replace: {
    signatures: [sig(p('str', 'STRING'), p('pattern', 'STRING'), p('repl', 'STRING'))],
    doc: '正则替换',
  },
  regexp_extract: {
    signatures: [sig(p('str', 'STRING'), p('pattern', 'STRING'), p('idx', 'INT'))],
    doc: '正则提取第 idx 组',
  },
  explode: { signatures: [sig(p('arr', 'ARRAY'))], doc: '把数组炸成多行' },
  date_trunc: {
    signatures: [sig(p('unit', 'STRING'), p('x', 'TIMESTAMP'))],
    doc: '按单位截断时间（如 day/hour/month）',
  },
}

// ── Spark ──────────────────────────────────────────────────────────────────
const SPARK: Record<string, SqlFunctionInfo> = {
  ...HIVE,
  date_trunc: {
    signatures: [sig(p('unit', 'STRING'), p('x', 'TIMESTAMP'))],
    doc: '按单位截断时间（如 day/hour）',
  },
  array_contains: { signatures: [sig(p('arr', 'ARRAY'), p('v'))], doc: '数组是否包含值' },
}

// ── MySQL（StarRocks / StarRocks Cluster）──────────────────────────────────
const MYSQL: Record<string, SqlFunctionInfo> = {
  ...COMMON,
  date_trunc: {
    signatures: [sig(p('unit', 'STRING'), p('x', 'DATETIME'))],
    doc: '按单位截断时间',
  },
  json_extract: {
    signatures: [sig(p('json_str', 'JSON'), p('path', 'STRING'))],
    doc: '从 JSON 按路径取值',
  },
  json_extract_scalar: {
    signatures: [sig(p('json_str', 'JSON'), p('path', 'STRING'))],
    doc: '从 JSON 按路径取标量值',
  },
  str_to_date: {
    signatures: [sig(p('str', 'STRING'), p('fmt', 'STRING'))],
    doc: '按格式把字符串转日期',
  },
}

// ── Trino ──────────────────────────────────────────────────────────────────
const TRINO: Record<string, SqlFunctionInfo> = {
  ...COMMON,
  date_trunc: {
    signatures: [sig(p('unit', 'STRING'), p('x', 'TIMESTAMP'))],
    doc: '按单位截断时间',
  },
  approx_distinct: { signatures: [sig(p('x'))], doc: '近似去重计数' },
  json_extract: {
    signatures: [sig(p('json_str', 'JSON'), p('path', 'STRING'))],
    doc: '从 JSON 按路径取值',
  },
  json_extract_scalar: {
    signatures: [sig(p('json_str', 'JSON'), p('path', 'STRING'))],
    doc: '从 JSON 按路径取标量值',
  },
  array_agg: { signatures: [sig(p('x'))], doc: '聚合成数组' },
  try_cast: { signatures: [sig(p('x'), p('type'))], doc: '尝试转换类型' },
}

// ── ClickHouse ─────────────────────────────────────────────────────────────
const CLICKHOUSE: Record<string, SqlFunctionInfo> = {
  ...COMMON,
  toDate: { signatures: [sig(p('x'))], doc: '转 Date' },
  toDateTime: { signatures: [sig(p('x'))], doc: '转 DateTime' },
  toString: { signatures: [sig(p('x'))], doc: '转字符串' },
  toInt64: { signatures: [sig(p('x'))], doc: '转 Int64' },
  formatDateTime: {
    signatures: [sig(p('x', 'DATETIME'), p('fmt', 'STRING'))],
    doc: '按格式输出时间',
  },
  toUnixTimestamp: { signatures: [sig(p('x', 'DATETIME'))], doc: '转 unix 时间戳' },
  uniq: { signatures: [sig(p('x'))], doc: '近似去重计数' },
  arrayJoin: { signatures: [sig(p('arr', 'ARRAY'))], doc: '把数组炸成多行' },
}

const CATALOG: Record<FunctionDialect, Record<string, SqlFunctionInfo>> = {
  hive: HIVE,
  spark: SPARK,
  mysql: MYSQL,
  trino: TRINO,
  clickhouse: CLICKHOUSE,
}

/** 查某方言下的函数（大小写不敏感）。 */
export function lookupFunction(dialect: FunctionDialect, name: string): SqlFunctionInfo | null {
  return CATALOG[dialect][name.toLowerCase()] ?? null
}

/** 列出某方言下全部函数（按名字排序，供补全）。 */
export function listFunctions(dialect: FunctionDialect): Array<[string, SqlFunctionInfo]> {
  return Object.entries(CATALOG[dialect]).sort((a, b) => a[0].localeCompare(b[0]))
}

/** SQL 关键字（查询编辑器常用，跨方言基本一致）。 */
export interface SqlKeyword {
  label: string
  insertText: string
  doc?: string
}

export const SQL_KEYWORDS: SqlKeyword[] = [
  { label: 'SELECT', insertText: 'SELECT ', doc: '查询列' },
  { label: 'FROM', insertText: 'FROM ', doc: '数据来源表' },
  { label: 'WHERE', insertText: 'WHERE ', doc: '过滤条件' },
  { label: 'GROUP BY', insertText: 'GROUP BY ', doc: '分组' },
  { label: 'HAVING', insertText: 'HAVING ', doc: '分组后过滤' },
  { label: 'ORDER BY', insertText: 'ORDER BY ', doc: '排序' },
  { label: 'LIMIT', insertText: 'LIMIT ', doc: '限制行数' },
  { label: 'JOIN', insertText: 'JOIN ', doc: '连接' },
  { label: 'INNER JOIN', insertText: 'INNER JOIN ', doc: '内连接' },
  { label: 'LEFT JOIN', insertText: 'LEFT JOIN ', doc: '左连接' },
  { label: 'RIGHT JOIN', insertText: 'RIGHT JOIN ', doc: '右连接' },
  { label: 'FULL JOIN', insertText: 'FULL JOIN ', doc: '全连接' },
  { label: 'CROSS JOIN', insertText: 'CROSS JOIN ', doc: '交叉连接' },
  { label: 'ON', insertText: 'ON ', doc: '连接条件' },
  { label: 'AS', insertText: 'AS ', doc: '别名' },
  { label: 'WITH', insertText: 'WITH ', doc: 'CTE（公共表表达式）' },
  { label: 'UNION', insertText: 'UNION ', doc: '合并结果（去重）' },
  { label: 'UNION ALL', insertText: 'UNION ALL ', doc: '合并结果（不去重）' },
  { label: 'DISTINCT', insertText: 'DISTINCT ', doc: '去重' },
  { label: 'CASE', insertText: 'CASE ', doc: '条件表达式' },
  { label: 'WHEN', insertText: 'WHEN ', doc: '条件分支' },
  { label: 'THEN', insertText: 'THEN ', doc: '分支结果' },
  { label: 'ELSE', insertText: 'ELSE ', doc: '兜底结果' },
  { label: 'END', insertText: 'END ', doc: '结束条件表达式' },
  { label: 'AND', insertText: 'AND ', doc: '逻辑与' },
  { label: 'OR', insertText: 'OR ', doc: '逻辑或' },
  { label: 'NOT', insertText: 'NOT ', doc: '逻辑非' },
  { label: 'IN', insertText: 'IN ', doc: '属于集合' },
  { label: 'EXISTS', insertText: 'EXISTS ', doc: '存在' },
  { label: 'BETWEEN', insertText: 'BETWEEN ', doc: '区间' },
  { label: 'LIKE', insertText: 'LIKE ', doc: '模糊匹配' },
  { label: 'IS NULL', insertText: 'IS NULL ', doc: '为空' },
  { label: 'IS NOT NULL', insertText: 'IS NOT NULL ', doc: '非空' },
  { label: 'TRUE', insertText: 'TRUE ', doc: '真' },
  { label: 'FALSE', insertText: 'FALSE ', doc: '假' },
]

/** 由签名目录生成 Monaco SignatureInformation 需要的 label 与参数偏移。 */
export interface BuiltSignature {
  label: string
  /** 每个参数在 label 里的 [start, end) 字符偏移（供 Monaco 高亮当前参数）。 */
  paramRanges: Array<[number, number]>
  doc?: string
}

export function buildSignatures(info: SqlFunctionInfo, funcName: string): BuiltSignature[] {
  return info.signatures.map((s) => {
    let label = `${funcName}(`
    const paramRanges: Array<[number, number]> = []
    s.params.forEach((prm, i) => {
      if (i > 0) label += ', '
      if (prm.optional) label += '['
      const start = label.length
      label += prm.name
      if (prm.type) label += `: ${prm.type}`
      paramRanges.push([start, label.length])
      if (prm.optional) label += ']'
    })
    label += ')'
    if (s.returnType) label += ` → ${s.returnType}`
    return { label, paramRanges, doc: info.doc }
  })
}

/**
 * 由「光标之前的文本」解析出正在调用的函数名与当前参数下标（0-based）。
 * 纯文本反向扫描：找最近的未闭合 `(`，再取函数名；统计顶层逗号数得到当前参数。
 * 光标落在字符串字面量内时返回 null（不弹签名）。
 */
export function resolveSignatureContext(
  textBeforeCursor: string,
): { name: string; activeParam: number } | null {
  // 若光标正处于未闭合的字符串里，不提示。
  if (insideQuote(textBeforeCursor)) return null

  let depth = 0
  let activeParam = 0
  let i = textBeforeCursor.length - 1
  let quote: string | null = null

  for (; i >= 0; i--) {
    const ch = textBeforeCursor[i]
    if (quote) {
      if (ch === quote && !isEscaped(textBeforeCursor, i)) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      continue
    }
    if (ch === ')') {
      depth++
    } else if (ch === '(') {
      if (depth === 0) break // 找到包裹光标的那个 '('
      depth--
    } else if (ch === ',' && depth === 0) {
      activeParam++
    }
  }
  if (i < 0) return null

  // i 指向 '('，往前取函数名（跳过空白，支持 db.func 形式）。
  let j = i - 1
  while (j >= 0 && /\s/.test(textBeforeCursor[j])) j--
  const end = j + 1
  while (j >= 0 && /[\w$]/.test(textBeforeCursor[j])) j--
  const name = textBeforeCursor.slice(j + 1, end)
  if (!name) return null
  return { name, activeParam }
}

function insideQuote(text: string): boolean {
  let quote: string | null = null
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quote) {
      if (ch === quote && !isEscaped(text, i)) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch
  }
  return quote !== null
}

function isEscaped(text: string, i: number): boolean {
  // 前面连续反斜杠数为奇数，则该字符被转义。
  let n = 0
  for (let k = i - 1; k >= 0 && text[k] === '\\'; k--) n++
  return n % 2 === 1
}
