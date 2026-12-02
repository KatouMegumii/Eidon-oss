/** 轨迹的检索与检查器页签（从 `trajectoryView` 拆出来，2026-10-29）。 */
import type { TrajectoryRecord } from './trajectoryView'

/** 搜索：把命中的行 id 收成集合（大小写不敏感，覆盖正文 / 参数 / 结果 / 工具名 / 思考）。 */
export function searchRecords(records: readonly TrajectoryRecord[], query: string): Set<string> {
  const needle = query.trim().toLowerCase()
  if (!needle) return new Set()
  const hits = new Set<string>()
  for (const record of records) {
    const haystack = [
      record.text,
      record.hint,
      record.argsText ?? '',
      record.resultText ?? '',
      record.tool?.name ?? '',
      record.item?.thinking ?? '',
    ]
      .join('\n')
      .toLowerCase()
    if (haystack.includes(needle)) hits.add(record.id)
  }
  return hits
}

export type InspectorTab =
  'overview' | 'content' | 'thinking' | 'tools' | 'usage' | 'params' | 'result' | 'raw'

const TAB_LABELS: Record<InspectorTab, string> = {
  overview: '概述',
  content: '内容',
  thinking: '思考',
  tools: '工具',
  usage: '用量',
  params: '参数',
  result: '结果',
  raw: '原始 JSON',
}

export const tabLabel = (tab: InspectorTab): string => TAB_LABELS[tab]

/**
 * 检查器的页签：**只列真有数据的页**。
 *
 * 这是跟 DSH 的一处有意差异：DSH 有「系统提示词 / 选项 / Schema / 差异」这些页，
 * 但那些数据 Eidon 现在没有落库；列出来只会是空页签，所以不列。
 */
export function inspectorTabs(record: TrajectoryRecord): InspectorTab[] {
  if (record.kind === 'tool') {
    const tabs: InspectorTab[] = ['overview', 'params']
    if (record.resultText) tabs.push('result')
    tabs.push('raw')
    return tabs
  }

  if (record.kind === 'user') {
    return record.text ? ['overview', 'content'] : ['overview']
  }

  const tabs: InspectorTab[] = ['overview']
  if (record.item?.text.trim()) tabs.push('content')
  if (record.item?.thinking.trim()) tabs.push('thinking')
  if (record.item && record.item.tools.length > 0) tabs.push('tools')
  if (record.usage) tabs.push('usage')
  return tabs
}
