import { isNumericDtype } from '../../lib/displayFormat'
import { AGG_LABELS } from '../../lib/chartSpec'

/**
 * 图表通道的两条取值规则（2026-11-19 从 `ChartDataPanel` 抽出）。
 *
 * 分开一个文件是为了能被单测直接钉住 —— 这两条都是"错了图就报错"的地方：
 * 默认聚合给错 = 一张图建出来就是红的。
 */

/**
 * 默认聚合：数值列 `sum`，其余 `count`。
 *
 * 判据与后端 `aggregation_allowed` 一致：`sum / avg` 要求数值，
 * `count / count_distinct / min / max` 任何 dtype 都行。
 */
export function defaultAggOf(dtype: string): string {
  return isNumericDtype(dtype) ? 'sum' : 'count'
}

/**
 * 这一列**能用**的聚合（顺序 = 下拉里的顺序）。
 *
 * 不是"全都给、点错再报错"：后端会拒（`NotAggregatable`），但先给一个必然失败的选项
 * 只是浪费用户一轮。文本列给计数 / 去重 / 最小 / 最大（字符串按字典序，`min/max` 合法）。
 */
export function aggsFor(dtype: string): { value: string; label: string }[] {
  const counting = [
    { value: 'count', label: AGG_LABELS.count! },
    { value: 'count_distinct', label: AGG_LABELS.count_distinct! },
  ]
  if (!isNumericDtype(dtype)) {
    return [
      ...counting,
      { value: 'min', label: AGG_LABELS.min! },
      { value: 'max', label: AGG_LABELS.max! },
    ]
  }
  return [
    { value: 'sum', label: AGG_LABELS.sum! },
    { value: 'avg', label: AGG_LABELS.avg! },
    ...counting,
    { value: 'min', label: AGG_LABELS.min! },
    { value: 'max', label: AGG_LABELS.max! },
  ]
}

/** 这一列的筛选能用哪些操作符（顺序 = 下拉里的顺序）。 */
export function filterOpsFor(
  dtype: string,
): { value: string; label: string; needsValue: boolean }[] {
  const text = !isNumericDtype(dtype) && !isDateDtype(dtype)
  const basic = [
    { value: 'eq', label: '等于', needsValue: true },
    { value: 'ne', label: '不等于', needsValue: true },
  ]
  const order = [
    { value: 'gt', label: '大于', needsValue: true },
    { value: 'ge', label: '大于等于', needsValue: true },
    { value: 'lt', label: '小于', needsValue: true },
    { value: 'le', label: '小于等于', needsValue: true },
  ]
  const empty = [
    { value: 'is_null', label: '为空', needsValue: false },
    { value: 'is_not_null', label: '不为空', needsValue: false },
  ]
  if (text) {
    return [
      ...basic,
      { value: 'contains', label: '包含', needsValue: true },
      { value: 'not_contains', label: '不包含', needsValue: true },
      { value: 'starts_with', label: '开头是', needsValue: true },
      { value: 'ends_with', label: '结尾是', needsValue: true },
      ...empty,
    ]
  }
  if (isDateDtype(dtype)) return [...basic, ...order, ...empty]
  return [...basic, ...order, ...empty]
}

/** 日期那几档 dtype（比较大小有意义、但没有"包含"）。 */
function isDateDtype(dtype: string): boolean {
  return dtype === 'date' || dtype === 'time' || dtype === 'timestamp'
}
