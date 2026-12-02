import type { JoinCondition } from './joinBuilder'

/**
 * 关联条件读成"人话"的两个小工具。
 *
 * 原来它们各有一份副本：`model/JoinCanvas.tsx:140,752` 与 `model/TableRelationDialog.tsx:65,68`
 * ——同一句话在两处实现，改一处漏一处（比如以后加一个操作符的读法）。
 */

/** `别名.列` → `列`（胶囊与清单上读的摘要不该再带一遍表名）。 */
export function stripAlias(ref: string): string {
  return ref.includes('.') ? ref.slice(ref.indexOf('.') + 1) : ref
}

/** 条件读成话：`会员ID = 会员ID`（多个条件用 `，` 连起来）。
 *
 * 半填的条件（只选了表、没选列）**不读出来**——它们本来就不算生效（`buildSql` 也会把它们
 * 当成"这条线还没配好"），读进摘要只会让人以为配好了。这条行为两处原本一致，照抄。 */
export function conditionsText(conditions: JoinCondition[]): string {
  return conditions
    .filter((c) => c.left !== '' && c.right !== '')
    .map((c) => `${stripAlias(c.left)} ${c.op} ${stripAlias(c.right)}`)
    .join('，')
}
