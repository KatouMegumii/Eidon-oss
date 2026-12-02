/**
 * 本地 SQL（分析 / 复合数据集）的补全素材：**DuckDB** 方言。
 *
 * 为什么单独一份、不复用 `lib/editor/sqlFunctions.ts`：那份目录服务的是 **远端 SQL 工作台**
 * （SQL 发给远端引擎：hive/spark/mysql/trino/clickhouse），与分析/复合这条**本地 DuckDB**
 * 是两套东西。混在一起既会让远端的方言目录漂移，也会让用户以为两边函数是一样的。
 *
 * 这里只收**确定存在**的 DuckDB 函数，并且**故意不收** `read_parquet` / `read_csv` /
 * `httpfs` 这类读文件与网络的函数：只读守卫会拒绝它们，提示里就不该出现。
 */

/** DuckDB 特有、远端引擎未必有的关键字（通用 SQL 关键字在 `sqlKeywords.ts` 里已覆盖）。 */
export const DUCKDB_KEYWORDS: Array<{ label: string; insertText: string; doc?: string }> = [
  {
    label: 'QUALIFY',
    insertText: 'QUALIFY ',
    doc: '窗口函数结果的过滤（写完 WHERE/GROUP BY 就能用）',
  },
  { label: 'UNNEST', insertText: 'UNNEST(${1:list})', doc: '把列表展开成多行' },
  { label: 'STRUCT_PACK', insertText: 'STRUCT_PACK(${1:name} := ${2:value})', doc: '构造 struct' },
  { label: 'LIST_VALUE', insertText: 'LIST_VALUE(${1:value})', doc: '构造 list' },
  { label: 'GROUP BY ALL', insertText: 'GROUP BY ALL', doc: '按所有未聚合的列分组' },
  {
    label: 'TRY_CAST',
    insertText: 'TRY_CAST(${1:expr} AS ${2:TYPE})',
    doc: '转换失败返回 NULL，不报错',
  },
  {
    label: 'EXCLUDE',
    insertText: 'EXCLUDE (${1:col})',
    doc: '在 SELECT * / 列清单里排除某些列（配合 * 使用）',
  },
  {
    label: 'ASOF JOIN',
    insertText: 'ASOF JOIN ${1:table} ON ${2:a} = ${3:b}',
    doc: '按最近匹配连接（时间序列场景常用）',
  },
]

export interface DuckdbFunction {
  name: string
  signature: string
  doc?: string
}

/** 聚合、字符串、日期、列表、条件与 JSON 里最常用的一批（按名字排序）。 */
export const DUCKDB_FUNCTIONS: DuckdbFunction[] = [
  { name: 'arg_max', signature: 'arg_max(arg, val)', doc: '取 val 最大时的 arg' },
  { name: 'arg_min', signature: 'arg_min(arg, val)', doc: '取 val 最小时的 arg' },
  { name: 'avg', signature: 'avg(x)', doc: '平均值' },
  { name: 'coalesce', signature: 'coalesce(a, b, ...)', doc: '第一个非 NULL' },
  { name: 'count', signature: 'count(x)', doc: '计数（count(*) 也行）' },
  { name: 'count_if', signature: 'count_if(cond)', doc: '满足条件的行数' },
  { name: 'date_diff', signature: "date_diff('day', start, end)", doc: '两个日期相差多少天/月/年' },
  { name: 'date_part', signature: "date_part('year', d)", doc: '取日期的某一部分' },
  {
    name: 'date_trunc',
    signature: "date_trunc('month', d)",
    doc: '按天/周/月/年截断（做时间轴最常用）',
  },
  { name: 'epoch', signature: 'epoch(ts)', doc: '时间戳 → 秒' },
  { name: 'greatest', signature: 'greatest(a, b, ...)', doc: '最大值（逐行比较，不是聚合）' },
  {
    name: 'json_extract',
    signature: 'json_extract(json, path)',
    doc: '取 JSON 里的值（结构保留）',
  },
  {
    name: 'json_extract_string',
    signature: 'json_extract_string(json, path)',
    doc: '取 JSON 里的值（转字符串）',
  },
  { name: 'lag', signature: 'lag(x, n) OVER (...)', doc: '窗口：往后取第 n 行' },
  { name: 'lead', signature: 'lead(x, n) OVER (...)', doc: '窗口：往前取第 n 行' },
  { name: 'least', signature: 'least(a, b, ...)', doc: '最小值（逐行比较，不是聚合）' },
  { name: 'length', signature: 'length(s)', doc: '字符串长度' },
  { name: 'list_filter', signature: 'list_filter(list, x -> cond)', doc: '过滤列表元素（lambda）' },
  {
    name: 'list_transform',
    signature: 'list_transform(list, x -> expr)',
    doc: '变换列表元素（lambda）',
  },
  { name: 'lower', signature: 'lower(s)', doc: '转小写' },
  { name: 'max', signature: 'max(x)', doc: '最大值' },
  { name: 'median', signature: 'median(x)', doc: '中位数' },
  { name: 'min', signature: 'min(x)', doc: '最小值' },
  { name: 'nullif', signature: 'nullif(a, b)', doc: 'a 等于 b 时返回 NULL' },
  { name: 'quantile_cont', signature: 'quantile_cont(x, 0.5)', doc: '连续分位数（0.5 = 中位数）' },
  { name: 'range', signature: 'range(start, stop)', doc: '生成整数序列（配合 UNNEST）' },
  { name: 'regexp_matches', signature: 'regexp_matches(s, pattern)', doc: '正则匹配 → 布尔' },
  { name: 'regexp_replace', signature: 'regexp_replace(s, pattern, replacement)', doc: '正则替换' },
  { name: 'replace', signature: 'replace(s, from, to)', doc: '替换子串' },
  { name: 'round', signature: 'round(x, n)', doc: '四舍五入到 n 位小数' },
  { name: 'row_number', signature: 'row_number() OVER (...)', doc: '窗口：行号' },
  { name: 'split_part', signature: 'split_part(s, delim, n)', doc: '按分隔符取第 n 段' },
  { name: 'stddev', signature: 'stddev(x)', doc: '标准差' },
  { name: 'strftime', signature: 'strftime(ts, format)', doc: '时间戳 → 字符串' },
  { name: 'strptime', signature: 'strptime(s, format)', doc: '字符串 → 时间戳' },
  { name: 'string_agg', signature: 'string_agg(x, sep)', doc: '把分组内的值拼成一个字符串' },
  { name: 'substr', signature: 'substr(s, start, len)', doc: '取子串' },
  { name: 'sum', signature: 'sum(x)', doc: '求和' },
  { name: 'trim', signature: 'trim(s)', doc: '去掉两端空白' },
  { name: 'upper', signature: 'upper(s)', doc: '转大写' },
]
