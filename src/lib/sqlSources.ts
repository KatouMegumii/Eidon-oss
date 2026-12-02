import type { ModelSourceOption } from './modelApi'
import { defaultAlias } from './modelAliases'

/**
 * 手写 SQL 模式下的「来源声明」：**由 SQL 正文自己推出来**。
 *
 * 为什么要有这个：手写 SQL 的人不该先在一排芯片里勾数据源（那是低代码那一条入口的事），
 * 他要做的就是写 SQL。但后端按"声明的来源"注册 DuckDB 视图——声明之外的表在 SQL 里
 * 根本不存在（P5.5 的边界就是这条）。两边合起来只有一个自然答案：
 * **SQL 里引用了谁，就声明谁**。这里做这件事，规则全部是确定性的纯文本推导，不用 AI，
 * 也不执行任何东西。
 *
 * 三条规则（都写进测试了）：
 * 1. `FROM x` / `JOIN x` 里的 `x` 就是表名（`FROM (` 子查询、`FROM read_parquet(...)`
 *    这类表函数不算）；
 * 2. 表名的解析顺序：`名字_v3`（指定版本）→ `名字`（该数据集**最新的 ready 版本**）
 *    → 用户在界面上改过的别名 → 都不是就说"不认识这个名字"，并原样报出来；
 * 3. 视图名**就用用户敲的那个名字**（原样，含大小写）：这样 SQL 里怎么写、DuckDB 里就怎么叫，
 *    不存在"我写 `orders`、你注册成 `Orders`"这种对不上的事。
 */

/** SQL 里被当作表名引用的标识符（去重、保序）。 */
export function tableNamesInSql(sql: string): string[] {
  const cleaned = stripCommentsAndStrings(sql)
  // FROM/JOIN 后面可以是 裸名 / "双引号" / `反引号` / [方括号]
  const re =
    /(?:^|[\s(,])(?:from|join)\s+(?:"([^"\n]+)"|`([^`\n]+)`|\[([^\]\n]+)\]|([\p{L}_][\p{L}\p{N}_$]*))/giu
  const out: string[] = []
  for (const m of cleaned.matchAll(re)) {
    const name = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim()
    if (name === '') continue
    // `FROM read_parquet('x')` 这种是表函数，不是数据集；`FROM select` 之类的关键字同理。
    const after = cleaned.slice((m.index ?? 0) + m[0].length)
    if (/^\s*\(/.test(after)) continue
    if (RESERVED_TABLE_WORDS.has(name.toLowerCase())) continue
    if (!out.includes(name)) out.push(name)
  }
  return out
}

const RESERVED_TABLE_WORDS = new Set(['select', 'values', 'lateral', 'only', 'dual', 'where'])

/**
 * 选择列表是不是"纯星号"（`SELECT *` / `SELECT t.*` / `SELECT a.*, b.*`）。
 *
 * 为什么要判这个：界面「来源」那一列是**列级**的尽力扫描（`别名.列`），`SELECT *` 里没有列级
 * 引用，于是每一列都标不出来源、显示「—」（用户："为什么自定义 SQL 里这样一段，出来的字段
 * 不会显示来源啊"）。星号是**纯投影**：结果里每一列都原样来自某个来源、没有计算——只有这种
 * 情况下才允许用"声明的来源字段"兜底标（而且只在唯一命中时才标，见向导里的 `origins` 兜底）。
 */
export function outerSelectIsStar(sql: string): boolean {
  const items = outerSelectItems(sql)
  if (items === null || items.length === 0) return false
  // 每一项都必须是 `*` 或 `x.*`；有表达式/函数/字面量就一律不认（宁可留「—」也不猜）
  return items
    .map(stripLeadingModifiers)
    .every((item) =>
      /^(\*|(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_\u00a1-\uffff][\w$\u00a1-\uffff]*)\.\*)$/.test(
        item,
      ),
    )
}

/** 一个标识符（裸名 / "双引号" / `反引号` / [方括号]）。 */
const IDENTIFIER =
  String.raw`(?:"[^"]+"|` +
  '`[^`]+`' +
  String.raw`|\[[^\]]+\]|[A-Za-z_\u00a1-\uffff][\w$\u00a1-\uffff]*)`

/** 单纯引用某一列：`列`、`表.列`、`表.*`。**不是**表达式。 */
const PLAIN_COLUMN_REF = new RegExp(`^(?:\\*|${IDENTIFIER}(?:\\s*\\.\\s*(?:\\*|${IDENTIFIER}))?)$`)

/** `DISTINCT` / `ALL` 是选择列表的修饰，不参与"这一项是什么"的判断。 */
function stripLeadingModifiers(item: string): string {
  return item.replace(/^\s*(?:distinct|all)\b/i, '').trim()
}

/**
 * 手写 SQL 里的**派生列**：选择列表中"算出来的"那些列（`count(*)`、`a.x + 1`、`upper(a.x)`…）。
 *
 * 为什么需要它：可视化那边建的字段能列出"名字 + 来源"，手写 SQL 里写出来的派生列也该用**同一
 * 套「来源」口径**显示（来源写 `SQL 手写`），否则同一个概念在两条路上各说一套。
 *
 * 口径（全确定性纯文本推导，不执行 SQL）：
 * - 只在**最外层**选择列表里找，且**必须显式写了 `AS 别名`**——没写别名的列名是引擎自己起的，
 *   界面不该替它猜；
 * - `SELECT a.x AS y` 这类**改名/透传不算派生**（列还是那一列，只是换了个名字，
 *   「输出字段」那一栏已经能改名）；
 * - `SELECT *` 一个都不算（星号是纯投影，没有"算"这件事）。
 */
export function sqlDerivedColumns(sql: string): Array<{ name: string; expression: string }> {
  const items = outerSelectItems(sql)
  if (items === null) return []
  const out: Array<{ name: string; expression: string }> = []
  for (const raw of items) {
    const item = stripLeadingModifiers(raw)
    // `表达式 AS 别名`：别名取显式写出来的那个（带引号也认），没有就跳过
    const m = new RegExp(`^([\\s\\S]+?)\\s+as\\s+(${IDENTIFIER})\\s*$`, 'i').exec(item)
    if (!m) continue
    const expression = m[1].trim()
    const name = m[2].trim().replace(/^["'`[]|["'`\]]$/g, '')
    if (name === '' || expression === '') continue
    if (PLAIN_COLUMN_REF.test(expression)) continue
    out.push({ name, expression })
  }
  return out
}

/**
 * 最外层 `SELECT` 列表的每一项（**原文**，顶层逗号切分；括号/字符串/引号标识符里的逗号不算）。
 *
 * 判不出来（没有顶层 `select`）返回 `null`——调用方据此"什么都不说"，而不是猜。
 * 这一份是 `outerSelectIsStar` 与 `sqlDerivedColumns` 的共同底座：两处都自己切一遍的话，
 * "什么算列表的边界"迟早会在两边漂开。
 *
 * 注释先**等长抹成空格**（`maskComments`），所以切出来的项里不会夹着注释符号，
 * 下标也不用重算；字符串字面量原样保留（表达式就长这样）。
 */
export function outerSelectItems(sql: string): string[] | null {
  const text = maskComments(sql)
  const items: string[] = []
  let depth = 0
  let started = false
  let itemStart = 0
  let i = 0
  const n = text.length

  const push = (end: number) => {
    const item = text.slice(itemStart, end).trim()
    if (item !== '') items.push(item)
  }

  while (i < n) {
    const ch = text[i]
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipQuoted(text, i, ch)
      continue
    }
    if (ch === '(') {
      depth += 1
      i += 1
      continue
    }
    if (ch === ')') {
      depth = Math.max(0, depth - 1)
      i += 1
      continue
    }
    if (/[A-Za-z_\u00a1-\uffff]/.test(ch)) {
      const start = i
      while (i < n && /[\w$\u00a1-\uffff]/.test(text[i])) i += 1
      if (depth === 0) {
        const word = text.slice(start, i).toLowerCase()
        if (!started && word === 'select') {
          started = true
          itemStart = i
          continue
        }
        // 顶层遇到 from / union… 选择列表就结束了（`SELECT 1` 这种没有 from 的也支持）
        if (started && STOP_WORDS.has(word)) {
          push(start)
          return items
        }
      }
      continue
    }
    if (started && depth === 0 && (ch === ',' || ch === ';')) {
      push(i)
      itemStart = i + 1
      if (ch === ';') return items
      i += 1
      continue
    }
    i += 1
  }

  if (!started) return null
  push(n)
  return items
}

const STOP_WORDS = new Set(['from', 'union', 'except', 'intersect', 'into'])

/** 注释**等长**抹成空格（换行留着，下标不变）；字符串/引号标识符里的 `--` 不算注释。 */
function maskComments(sql: string): string {
  const out = Array.from(sql)
  let i = 0
  const n = sql.length
  while (i < n) {
    const ch = sql[i]
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipQuoted(sql, i, ch)
      continue
    }
    const two = sql.slice(i, i + 2)
    if (two === '--') {
      const nl = sql.indexOf('\n', i)
      const stop = nl === -1 ? n : nl
      for (let k = i; k < stop; k += 1) out[k] = ' '
      i = stop
      continue
    }
    if (two === '/*') {
      const close = sql.indexOf('*/', i + 2)
      const stop = close === -1 ? n : close + 2
      for (let k = i; k < stop; k += 1) {
        if (sql[k] !== '\n') out[k] = ' '
      }
      i = stop
      continue
    }
    i += 1
  }
  return out.join('')
}

/** 跳过一个引号包裹的片段（`''` / `""` 是转义），返回结束引号之后的下标。 */
function skipQuoted(sql: string, start: number, quote: string): number {
  let i = start + 1
  while (i < sql.length) {
    if (sql[i] === quote) {
      if (sql[i + 1] === quote) {
        i += 2
        continue
      }
      return i + 1
    }
    i += 1
  }
  return sql.length
}

/**
 * 去掉注释与字符串字面量：名字扫描必须在"没有注释、没有字符串"的文本上做，
 * 否则 `WHERE name = 'from 订单明细'` 会被当成一次表引用。
 */
export function stripCommentsAndStrings(sql: string): string {
  let out = ''
  for (let i = 0; i < sql.length; i += 1) {
    const two = sql.slice(i, i + 2)
    if (two === '--') {
      const nl = sql.indexOf('\n', i)
      i = nl === -1 ? sql.length : nl
      continue
    }
    if (two === '/*') {
      const end = sql.indexOf('*/', i + 2)
      i = end === -1 ? sql.length : end + 1
      out += ' '
      continue
    }
    const ch = sql[i]
    if (ch === "'") {
      // 单引号字符串（'' 是转义的单引号）
      i += 1
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2
          continue
        }
        if (sql[i] === "'") break
        i += 1
      }
      out += ' '
      continue
    }
    out += ch
  }
  return out
}

/**
 * 补全 / "插入表名"用的名字清单：与 `resolveSqlDeclaration` **同一套规则**。
 *
 * - 每个版本都有一个 `名字_vN`（精确指定版本）；
 * - 同一个数据集只把**裸名**给最新的 ready 版本；
 * - 顺序与 `sources` 一致（界面上的顺序稳定，补全列表不会自己跳）。
 */
export function indexSourceNames(
  sources: ModelSourceOption[],
): Array<{ versionId: string; name: string; label: string; isBare: boolean }> {
  const versionNo = (label: string) => Number(label.replace(/\D+/g, '')) || 0
  const latestByDataset = new Map<string, ModelSourceOption>()
  for (const s of sources) {
    const current = latestByDataset.get(s.datasetName)
    if (!current || versionNo(s.versionLabel) > versionNo(current.versionLabel)) {
      latestByDataset.set(s.datasetName, s)
    }
  }
  const out: Array<{ versionId: string; name: string; label: string; isBare: boolean }> = []
  for (const s of sources) {
    const bare = defaultAlias(s.datasetName)
    const isLatest = latestByDataset.get(s.datasetName)?.versionId === s.versionId
    out.push({
      versionId: s.versionId,
      name: isLatest ? bare : `${bare}_${s.versionLabel}`,
      label: `${s.datasetName} · ${s.versionLabel}`,
      isBare: isLatest,
    })
  }
  return out
}

export interface SqlSourceRef {
  versionId: string
  /** 视图名 = 用户在 SQL 里敲的那个名字（原样）。 */
  alias: string
}

export interface SqlDeclaration {
  /** 按**在 SQL 里出现的顺序**排好的来源（顺序稳定 = 生成/预览可复现）。 */
  refs: SqlSourceRef[]
  /** SQL 里出现、但对不上任何一个数据集的表名（界面要如实报出来）。 */
  unknown: string[]
  /** 扫出来的表名（含 unknown，调试/提示用）。 */
  tableNames: string[]
}

/**
 * SQL → 来源声明。`overrides` 是用户在界面上改过的别名（按版本 id），
 * 也认——他可能先在可视化那边改了名字，再切到 SQL 里用。
 */
export function resolveSqlDeclaration(
  sql: string,
  sources: ModelSourceOption[],
  overrides: Record<string, string> = {},
): SqlDeclaration {
  const tableNames = tableNamesInSql(sql)
  const candidates = new Map<string, string>() // 小写名 → versionId
  const remember = (name: string, versionId: string) => {
    const key = name.trim().toLowerCase()
    if (key !== '' && !candidates.has(key)) candidates.set(key, versionId)
  }

  // 「裸名」给该数据集最新的 ready 版本；`名字_vN` 给指定版本。
  const latestByDataset = new Map<string, ModelSourceOption>()
  const versionNo = (label: string) => Number(label.replace(/\D+/g, '')) || 0
  for (const s of sources) {
    const bare = defaultAlias(s.datasetName)
    remember(`${bare}_${s.versionLabel}`, s.versionId)
    const current = latestByDataset.get(s.datasetName)
    if (!current || versionNo(s.versionLabel) > versionNo(current.versionLabel)) {
      latestByDataset.set(s.datasetName, s)
    }
  }
  for (const s of latestByDataset.values()) remember(defaultAlias(s.datasetName), s.versionId)
  for (const s of sources) {
    const override = overrides[s.versionId]?.trim()
    if (override) remember(override, s.versionId)
  }

  const refs: SqlSourceRef[] = []
  const unknown: string[] = []
  for (const name of tableNames) {
    const versionId = candidates.get(name.toLowerCase())
    if (!versionId) {
      unknown.push(name)
      continue
    }
    if (!refs.some((r) => r.versionId === versionId)) refs.push({ versionId, alias: name })
  }
  return { refs, unknown, tableNames }
}
