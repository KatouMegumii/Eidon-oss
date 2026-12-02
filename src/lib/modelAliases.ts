import type { ModelSourceOption } from './modelApi'

/**
 * 别名（SQL 里的表名）的默认值与去重——**只定义一次**：向导、定义编辑器、展示层共用。
 *
 * 默认取数据集名：用户写 SQL 时最该看到的东西就是"这张表是哪份数据"。中文名可以直接当
 * 表名（DuckDB 里 `FROM "订单明细"` 合法，后端 `is_safe_alias` 允许），所以不做音译。
 * 同名（同一个数据集的两个版本都选进来）时加 `_2`、`_3`…。
 */
export function defaultAlias(datasetName: string): string {
  // 去掉后端会拒绝的字符（空格/引号/点/括号/分号…），空格折成下划线更贴近"表名"的写法。
  const cleaned = datasetName
    .trim()
    .replace(/[\s]+/g, '_')
    .replace(/["'`.,;()[\]\\/%$]/g, '')
  return cleaned === '' ? '来源' : cleaned.slice(0, 64)
}

/** 在当前已占用的别名里挑一个不冲突的（`订单明细` → `订单明细_2`）。 */
export function uniqueAlias(base: string, taken: string[]): string {
  if (!taken.some((t) => t.toLowerCase() === base.toLowerCase())) return base
  for (let i = 2; i < 999; i += 1) {
    const candidate = `${base}_${i}`
    if (!taken.some((t) => t.toLowerCase() === candidate.toLowerCase())) return candidate
  }
  return base
}

/**
 * 按**选中顺序**算出每个来源的别名。
 *
 * `overrides` 是用户改过的名字（按版本 id 存，所以调换顺序不会丢名字）。
 *
 * 返回两组值，别混用：
 * - `shown`：输入框里显示什么。用户改过就**原样**显示（哪怕正清空到一半是空的）——
 *   把空值立刻弹回默认名，等于让人没法从头重打一个名字（实测踩到过）。
 * - `effective`：SQL 与提交用哪个。空值回落默认名并做去重（同名加 `_2`），
 *   所以永远不会提交一个"空的表名"。
 */
export function resolveAliases(
  ordered: ModelSourceOption[],
  overrides: Record<string, string>,
): { shown: string[]; effective: string[] } {
  const shown = ordered.map((s) =>
    Object.prototype.hasOwnProperty.call(overrides, s.versionId)
      ? overrides[s.versionId]
      : defaultAlias(s.datasetName),
  )

  const taken: string[] = []
  const effective = ordered.map((s, i) => {
    const wanted = shown[i].trim() || defaultAlias(s.datasetName)
    const alias = uniqueAlias(wanted, taken)
    taken.push(alias)
    return alias
  })

  return { shown, effective }
}
