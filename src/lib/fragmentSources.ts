/**
 * 「这个字段是从哪儿来的」——**一套口径，两条创作路径共用**。
 *
 * 读法与右边那一栏「输出字段」保持一致：**名称列写列名，来源列写它来自哪张表**
 * （`订单明细`）。因此片段里的 `别名.列` 在这里会被拆成两半用，而不是整串塞在一格里；
 * 完整的那串（`订单明细.gmv`）留在 title 上，鼠标停一下就有。
 *
 * 可视化那边建的字段（改类型 / 公式）能说清"引用了哪些来源字段"；手写 SQL 里的派生列
 * （`count(*) AS n`）说不清引用，所以它的「来源」就写 `SQL 手写`。两处用同一个列头（`来源`）、
 * 同一个取值形状，用户切模式时看到的是同一个概念，而不是两套词。
 *
 * 这里全是**纯文本推导 + 纯函数**：不执行 SQL、不读引擎（与 `sqlSources.ts` 同一档纪律）。
 */

import {
  AGG_FN_DISTINCT,
  AGG_FN_LABELS,
  fieldProblem,
  CAST_TARGETS,
  FILTER_OPS,
  splitRef,
  tableAlias,
  DIM_OP_LABELS,
  type Fragment,
} from './joinBuilder'
import { stripCommentsAndStrings } from './sqlSources'

/** 「来源」列里，手写 SQL 派生列的取值。 */
export const SQL_HANDWRITTEN = 'SQL 手写'

/** 判不出来源时「来源」列的取值（不装成有来源）。 */
export const NO_ORIGIN = '—'

/** 一个来源（只有别名参与——列名在片段里已经是 `别名.列` 的形式）。 */
export interface OriginSource {
  alias: string
  /** 列名 → 类型（可选：读不到就没有这一项 ⇒ 界面什么都不拦）。 */
  dtypes?: Record<string, string>
}

/**
 * 表达式里引用到的**来源字段**（`别名.列`，按出现顺序去重）。
 *
 * 为什么两种写法都要认：片段里的字段引用写的是来源别名（`订单明细.金额`，`buildSql` 生成时
 * 映射成 `a."金额"`），而派生列的表达式是**用户自己敲的 SQL 片段**，那里的表名是 SQL 里的
 * 表别名（`a."gmv" * 0.8`，占位提示就是这么写的）。来源这一列要给人看，所以统一显示成前者。
 *
 * 认不出来的限定名（不属于任何来源）**不当来源**，也不瞎猜。
 */
export function refsInExpression(expression: string, sources: OriginSource[]): string[] {
  if (expression.trim() === '') return []
  const byQualifier = new Map<string, string>()
  sources.forEach((source, index) => {
    // 表别名（a/b/c）与来源别名都指同一份来源；来源别名优先（后写的不覆盖先写的）
    if (!byQualifier.has(tableAlias(index).toLowerCase())) {
      byQualifier.set(tableAlias(index).toLowerCase(), source.alias)
    }
    if (!byQualifier.has(source.alias.toLowerCase())) {
      byQualifier.set(source.alias.toLowerCase(), source.alias)
    }
  })

  const cleaned = stripCommentsAndStrings(expression)
  const ident =
    `(?:"([^"\\n]+)"|` +
    '`([^`\\n]+)`' +
    `|\\[([^\\]\\n]+)\\]|([A-Za-z_\\u00a1-\\uffff][\\w$\\u00a1-\\uffff]*))`
  const re = new RegExp(`${ident}\\s*\\.\\s*${ident}`, 'g')
  const out: string[] = []
  for (const m of cleaned.matchAll(re)) {
    const qualifier = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim()
    const column = (m[5] ?? m[6] ?? m[7] ?? m[8] ?? '').trim()
    if (qualifier === '' || column === '') continue
    const alias = byQualifier.get(qualifier.toLowerCase())
    if (!alias) continue
    const ref = `${alias}.${column}`
    if (!out.includes(ref)) out.push(ref)
  }
  return out
}

/**
 * `别名.列` → 名称列要的列名 + 来源列要的表名。
 *
 * 拆不开（用户手滑写了个没有点的字符串）时就原样当列名、来源留空——不猜。
 */
export function splitFieldRef(ref: string): { column: string; table: string } {
  const parts = splitRef(ref)
  if (parts) return { column: parts.column, table: parts.alias }
  // 只选了表、还没选列（`会员.`）：**表要知道**（那一行的表下拉得停在这张表上，不能跳回第一个表），
  // 列算空的（名称列会写"还没选字段"，这一条也算"没填完"）。
  if (ref.endsWith('.')) return { column: '', table: ref.slice(0, -1) }
  return { column: ref, table: '' }
}

/** 「来源」列要显示的文字：多列用顿号连起来；一列都没有就明说 `—`。 */
export function formatRefs(refs: string[]): string {
  return refs.length === 0 ? NO_ORIGIN : refs.join('、')
}

/**
 * 「新建字段」管的那两类片段（改类型 / 公式）。
 *
 * 单独一个类型守卫：列表与数量都要按它挑片段，散着写 `f.kind === 'cast' || ...` 迟早漏一处
 * （去重 `dedup` 还在模型里，只是没有创建入口了）。
 */
export function isFieldFragment(
  fragment: Fragment,
): fragment is Extract<Fragment, { kind: 'cast' | 'derive' | 'agg' | 'dim' | 'bucket' }> {
  return (
    fragment.kind === 'cast' ||
    fragment.kind === 'derive' ||
    fragment.kind === 'agg' ||
    fragment.kind === 'dim' ||
    fragment.kind === 'bucket'
  )
}

/** 「新建字段」的大类（用户定的四档 + 一直在的"改类型"）。 */
export type FieldCategory = 'calc' | 'dim' | 'bucket' | 'adv' | 'cast'

export const FIELD_CATEGORY_LABELS: Record<FieldCategory, string> = {
  calc: '计算',
  dim: '维度',
  bucket: '分桶',
  adv: '高级',
  cast: '改类型',
}

/** 一个片段属于哪个大类（列表里那枚徽章、编辑卡顶部的下拉都用它）。 */
export function fieldCategoryOf(fragment: Fragment): FieldCategory {
  if (fragment.kind === 'agg') return 'calc'
  if (fragment.kind === 'dim') return 'dim'
  if (fragment.kind === 'bucket') return 'bucket'
  if (fragment.kind === 'cast') return 'cast'
  return 'adv'
}

/** 一条筛选的摘要（列表里那一行读得懂的部分）。 */
export interface FilterSummary {
  /** 名称列：**列名**（表在哪由 `table` / 「来源」列交代，与「输出字段」同一种读法）。 */
  field: string
  /** 「来源」列：过滤的是**哪张表**的字段。 */
  origin: string
  /** 完整的 `别名.列`（title 用；`field`/`origin` 都是从它拆出来的）。 */
  ref: string
  /** 运算符的中文说明（大于 / 包含 / 为空…）。 */
  opLabel: string
  value: string
  /** 这个运算符要不要填值（`为空` 不要）。 */
  needsValue: boolean
  /** 还缺字段/值 → `buildSql` 不会让它生效，界面要标出来。 */
  incomplete: boolean
}

export function summarizeFilter(fragment: Extract<Fragment, { kind: 'filter' }>): FilterSummary {
  const meta = FILTER_OPS.find((o) => o.value === fragment.op)
  const needsValue = meta?.needsValue !== false
  const ref = fragment.field.trim()
  const { column, table } = splitFieldRef(ref)
  return {
    // 没选列时名称列照样要有个说法（与"改类型"那一档同一个写法），别留一格空白
    field: column === '' ? '还没选字段' : column,
    // 筛选不是"产生新列"，来源要回答的是"过滤的是哪张表"——没有表（字段是手写的）就留 `—`
    origin: table === '' ? NO_ORIGIN : table,
    ref,
    opLabel: meta?.label ?? fragment.op,
    value: fragment.value,
    needsValue,
    incomplete: column === '' || (needsValue && fragment.value.trim() === ''),
  }
}

/**
 * 这条字段**还缺什么**：口径搬到了 `joinBuilder.fieldProblem`（生成 SQL 那一侧也要用它，
 * 而 `joinBuilder` 不能反过来 import 这里）。这里只是**转出去**，调用方照旧从本模块拿。
 */
export { aggFnAcceptsDtype, fieldProblem } from './joinBuilder'

/** 一条「新建字段」的摘要。 */
export interface FieldSummary {
  /** 列表里那一行的大字：改类型是原**列名**，公式是新列名（没起名时给个占位说明）。 */
  title: string
  /**
   * 这一行的唯一标识（无障碍名字用）：改类型是 `别名.列`，公式是新列名。
   *
   * 为什么要它：名称列现在只写列名，两张表有同名列时"移除 gmv"会撞名——按钮的 aria-label
   * 必须能唯一指向一行。
   */
  ref: string
  /** 右侧补充说明：改类型是 `→ 整数`，公式是 `= a."gmv" * 0.8`。 */
  detail: string
  /** 「来源」列：引用到的来源字段（表达式里出现的那些）。 */
  refs: string[]
  /**
   * 「来源」列**显示的文字**。
   *
   * 为什么单独给一个字段而不是让界面用 `formatRefs(refs)`：改类型 / 筛选的来源是**哪张表**
   * （名称列已经写着列名了，来源里再重复一遍列名就是噪声）；公式才需要把引用到的列列出来。
   */
  origin: string
  /** 还缺名字/表达式/字段 → 不会生效，界面要标出来。 */
  incomplete: boolean
}

/** 一条片段的摘要（改类型 / 公式两种）。 */
export function summarizeField(
  fragment: Extract<Fragment, { kind: 'cast' | 'derive' | 'agg' | 'dim' | 'bucket' }>,
  sources: OriginSource[],
): FieldSummary {
  if (fragment.kind === 'agg') {
    const name = fragment.name.trim()
    const fieldRef = fragment.field.trim()
    const fnLabel = fragment.fn === undefined ? '' : AGG_FN_LABELS[fragment.fn]
    const distinct =
      fragment.fn !== undefined &&
      fragment.distinct === true &&
      AGG_FN_DISTINCT[fragment.fn] === 'ok'
    // 读起来就是一句话：「求和(金额)」+「按 订单ID 分组」
    const call =
      fragment.fn === undefined
        ? '还没选计算方式'
        : fragment.fn === 'rows'
          ? '行数'
          : `${fnLabel}(${distinct ? '去重 ' : ''}${fieldRef === '' ? '还没选字段' : fieldRef})`
    // 分组依据里"点了 ＋ 还没选字段"的行照原样写出来（空着一格），别把没配的说成配好了
    const partition = fragment.partition ?? []
    const picked = partition.filter((p) => p.column.trim() !== '')
    const where =
      fragment.window === false
        ? '（整条查询按分组聚合）'
        : partition.length === 0
          ? // 一列都没配 = 按关联键分组（这是**正常状态**，不是"还缺什么"）
            '（按关联键分组）'
          : picked.length > 0
            ? `（按 ${picked.map((p) => p.column).join('、')} 分组${
                picked.length < partition.length
                  ? `，还有 ${partition.length - picked.length} 格没选`
                  : ''
              }）`
            : '（分组依据还缺字段）'
    const ref = `${fragment.table.trim()}.${fieldRef}`
    return {
      title: name === '' ? '未命名' : name,
      ref: name === '' ? ref : name,
      detail: `${call}${where}`,
      refs: fieldRef === '' || fragment.table.trim() === '' ? [] : [ref],
      origin: fragment.table.trim() === '' ? NO_ORIGIN : fragment.table.trim(),
      incomplete: fieldProblem(fragment, sources) !== null,
    }
  }
  if (fragment.kind === 'dim') {
    const name = fragment.name.trim()
    const table = fragment.table.trim()
    const fields = (fragment.fields ?? []).map((f) => f.trim()).filter((f) => f !== '')
    // 读起来就是一句话：「截取(城市, 1, 2)」/「拼接(省、市)」/「合并空值(城市 → 未知)」
    const args: string[] = [fields.length === 0 ? '还没选字段' : fields.join('、')]
    if (fragment.op === 'substr')
      args.push(String(fragment.start ?? 1), String(fragment.length ?? 0))
    if (fragment.op === 'coalesce' && (fragment.fallback ?? '').trim() !== '') {
      args.push(`兜底 ${fragment.fallback?.trim()}`)
    }
    return {
      title: name === '' ? '未命名' : name,
      ref: name === '' ? `${table}.${fields[0] ?? ''}` : name,
      detail: `${DIM_OP_LABELS[fragment.op]}（${args.join('，')}）`,
      refs: table === '' ? [] : fields.map((f) => `${table}.${f}`),
      origin: table === '' ? NO_ORIGIN : table,
      incomplete: fieldProblem(fragment, sources) !== null,
    }
  }
  if (fragment.kind === 'bucket') {
    const name = fragment.name.trim()
    const table = fragment.table.trim()
    const field = fragment.field.trim()
    const steps =
      fragment.mode === 'range'
        ? `${fragment.bins ?? 0} 段等宽（${fragment.min ?? '?'} ~ ${fragment.max ?? '?'}）`
        : `${fragment.conds.length} 档按条件`
    // 空值这一档也写出来：它是"分桶必须显式交代"的两件事之一，摘要里不该缺
    const nulls = (fragment.nullLabel ?? '').trim()
    return {
      title: name === '' ? '未命名' : name,
      ref: name === '' ? `${table}.${field}` : name,
      detail: `${steps}，空值 → ${nulls === '' ? `其它（${fragment.elseLabel.trim() || '还没说'}）` : nulls}，其它 → ${
        fragment.elseLabel.trim() || '还没说'
      }`,
      refs: table === '' || field === '' ? [] : [`${table}.${field}`],
      origin: table === '' ? NO_ORIGIN : table,
      incomplete: fieldProblem(fragment, sources) !== null,
    }
  }
  if (fragment.kind === 'cast') {
    const ref = fragment.field.trim()
    const target = CAST_TARGETS.find((t) => t.value === fragment.target)
    const { column, table } = splitFieldRef(ref)
    return {
      title: column === '' ? '还没选字段' : column,
      ref,
      detail: `→ ${target?.label ?? fragment.target}`,
      refs: refsInExpression(ref, sources),
      // 「就地改类型」由左边的种类徽章说；来源列回答的是"哪张表的字段"（与筛选、输出字段同一套读法）
      origin: table === '' ? NO_ORIGIN : table,
      incomplete: column === '',
    }
  }
  const name = fragment.name.trim()
  const expression = fragment.expression.trim()
  const refs = refsInExpression(expression, sources)
  return {
    title: name === '' ? '未命名' : name,
    ref: name,
    detail: expression === '' ? '= 还没写表达式' : `= ${expression}`,
    refs,
    origin: expression === '' ? NO_ORIGIN : formatRefs(refs),
    incomplete: fieldProblem(fragment, sources) !== null,
  }
}

/**
 * 页头那两枚按钮上的数量（`筛选 2` / `新建字段 1`）。
 *
 * 为什么要露出来：这两个弹窗平时是关着的，数量是"我看不出来我配过东西"的唯一线索——
 * 一条都没有时不显示，配了之后一眼能看到。
 */
export function fragmentCount(fragments: Fragment[], kind: 'filter' | 'field'): number {
  return fragments.filter((f) => (kind === 'filter' ? f.kind === 'filter' : isFieldFragment(f)))
    .length
}
