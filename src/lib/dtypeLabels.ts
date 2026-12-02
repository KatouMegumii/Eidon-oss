import type { FieldDtype } from './fileIngestApi'

/** 中 + 英 双标签（悬浮提示 / 下拉选项用）。 */
export const DTYPE_LABEL_FULL: Record<FieldDtype, string> = {
  string: '字符串 String',
  integer: '整数 Integer',
  decimal: '小数 Decimal',
  float: '浮点数 Float',
  boolean: '布尔 Boolean',
  json: 'JSON',
  date: '日期 Date',
  time: '时间 Time',
  timestamp: '时间戳 Timestamp',
  unknown: '未知 Unknown',
}

/**
 * 类型的中文标签（读不到就给原始串）—— **全仓唯一一份**。
 *
 * 2026-10-14 code review：`FieldEditCard` 与 `joinBuilder` 里各有一份实现，
 * 只差签名（一个收 `string | undefined` 并为此返回 `undefined`）。
 * 合并取**宽的那一版**：`joinBuilder` 的调用点传的是 `string`，宽签名天然兼容。
 */
export function dtypeHint(dtype: string | undefined): string | undefined {
  if (!dtype) return undefined
  return DTYPE_LABEL_FULL[dtype as FieldDtype] ?? dtype
}
