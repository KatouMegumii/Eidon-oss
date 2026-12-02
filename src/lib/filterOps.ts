import type { FilterOp } from './fileIngestApi'

/**
 * 筛选操作符的**文案与"要不要值"的唯一一份**。
 *
 * 这个仓库里其实有**两套**操作符词汇，别把它们混在一起（值域不同、走的后端也不同）：
 * 1. 关联/预设片段家族：`=`/`!=`/`contains`/`is null` —— 表在 `lib/joinBuilder.ts` 的 `FILTER_OPS`
 *    （已经只有一份，带 `needsValue`）；
 * 2. 导入侧"数据 wrangler"家族：`equals`/`notequals`/`greater`/…/`missing`/`empty` ——
 *    **这一套原来有两份**（`import/DwDetailPanel.tsx` 的 `opLabel` 与
 *    `import/DataVersionPreview.tsx` 的 `opList`），本文件把它们的**文案**与**要不要输入值**收成一份。
 *
 * （原来还有第三套：分析/QueryPlan 家族的 `eq`/`ne`/…（文案表在 `lib/analysisPlan.ts`）——
 * 2026-09-22 分析功能整体停用后跟着删掉了。）
 *
 * **顺序也收在这一份里**（`WRANGLER_NUMERIC_OPS` / `WRANGLER_TEXT_OPS`）：原来两处各排一套
 * （DVP 把「包含」排第一、DwDetailPanel 把「等于」排第一），同一个操作符在两个下拉里位置不同。
 * 现在统一取"等于/不等于在前、缺失类垫底"这一套（与关联条件的直觉一致）。
 */

/** 不需要用户输入值的操作符（选了它们就该把输入框收起来）。 */
export const NO_VALUE_OPS: readonly string[] = ['missing', 'nonmissing', 'empty', 'nonempty']

/** 这一条操作符需不需要值（两处原来是各写一遍的 `includes([...])`）。 */
export function needsValueForOp(op?: string | null): boolean {
  return !!op && !NO_VALUE_OPS.includes(op)
}

/** 数据 wrangler 家族的中文名（两份 `opLabel`/`opList` 的并集）。 */
export const WRANGLER_OP_LABELS: Record<string, string> = {
  equals: '等于',
  notequals: '不等于',
  greater: '大于',
  greaterorequal: '大于或等于',
  less: '小于',
  lessorequal: '小于或等于',
  between: '介于',
  contains: '包含',
  notcontains: '不包含',
  startswith: '开头为',
  endswith: '结尾为',
  empty: '为空',
  nonempty: '非空',
  missing: '缺失',
  nonmissing: '非缺失',
}

/**
 * 数值列能用的操作符，**顺序即下拉里的顺序**。
 *
 * 与 `WRANGLER_TEXT_OPS` 共用同一副骨架：**等于/不等于 → 比较或文本匹配 → 包含类 → 缺失类**。
 * 差别只在第 2、3 段：数值列不给 开头为/结尾为/不包含，文本列不给 大于/小于
 * （后端要 CAST，给文本列这些只会报错）。两套都保留 `contains`：数值列按字符串包含在
 * Data Wrangler 里是允许的。
 */
export const WRANGLER_NUMERIC_OPS: readonly FilterOp[] = [
  'equals',
  'notequals',
  'greater',
  'greaterorequal',
  'less',
  'lessorequal',
  'contains',
  'missing',
  'nonmissing',
]

/** 非数值列（文本/布尔/日期）能用的操作符，顺序同上。 */
export const WRANGLER_TEXT_OPS: readonly FilterOp[] = [
  'equals',
  'notequals',
  'startswith',
  'endswith',
  'contains',
  'notcontains',
  'missing',
  'nonmissing',
]

/** 按列类型取操作符清单（唯一入口：两处下拉都从这里拿）。 */
export function wranglerOpsFor(isNumeric: boolean): readonly FilterOp[] {
  return isNumeric ? WRANGLER_NUMERIC_OPS : WRANGLER_TEXT_OPS
}

/** 取中文名；没登记过的操作符**原样返回**（不要显示成 undefined）。 */
export function wranglerOpLabel(op: string): string {
  return WRANGLER_OP_LABELS[op] ?? op
}
