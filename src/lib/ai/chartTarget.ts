/**
 * 图表工具的**目标解析**（2026-11-20 续 agent 工具面）。
 *
 * 从 `chartTools` 拆出来的是"从现有环境里找出这枚图表、以及它该对着哪一版数据校验"
 * 这一段：既不是工具声明，也不是纯逻辑（要读桥与缓存），单独一层好读也好测。
 */
import { datasetApi, type DatasetVersion } from '../datasetApi'
import { getPageBridge } from '../bridges'
import { nodeLabel } from '../pageEditor/nodes'
import { queryClient } from '../queryClient'
import { versionFieldsQuery } from '../versionQueries'
import type { AnalysisProps, PageNode } from '../pageLayoutApi'
import type { ChartConfigView } from './chartDescribe'
import { chartConfigView } from './chartDescribe'
import { parseChartPatch, type ChartFieldMeta, type ChartPatch } from './chartSpecOps'

/** 一次读取的字段上限：模型只需知道字段名与类型，不需要整份 schema 细节。 */
export const MAX_CHART_FIELDS = 200

/** 从工具入参里摘出画布属性，剩下的就是图表补丁。 */
export function patchOf(args: Record<string, unknown>, drop: string[]): ChartPatch {
  const raw: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(args)) {
    if (drop.includes(key)) continue
    if (value !== undefined) raw[key] = value
  }
  return parseChartPatch(raw)
}

/**
 * 这一版数据集里**可以拿来画图**的字段。
 *
 * 只有可见字段能进图表（与右栏的字段选择器同一条口径：隐藏字段是对下游关掉的）。
 * 版本对不上就如实报错 —— 钉住的版本换了来源、或者还在导入中，都不该假装能画。
 */
export async function chartFields(
  datasetId: string,
  pinned: string | null,
): Promise<{ versionId: string; datasetName: string; fields: ChartFieldMeta[] }> {
  const dataset = await datasetApi.get(datasetId)
  const versions: DatasetVersion[] = await datasetApi.listVersions(datasetId)
  let versionId = pinned
  if (versionId) {
    const hit = versions.find((v) => v.id === versionId)
    if (!hit) throw new Error(`版本 ${versionId} 不属于数据集「${dataset.name}」`)
    if (hit.status !== 'ready') {
      throw new Error(`版本 ${versionId} 还在 ${hit.status}，还不能拿来画图`)
    }
  } else {
    const latest = versions[0]
    if (!latest) throw new Error(`数据集「${dataset.name}」还没有版本，先导入数据`)
    if (latest.status !== 'ready') {
      throw new Error(`数据集「${dataset.name}」的最新版本还在 ${latest.status}，等它跑完再画`)
    }
    versionId = latest.id
  }
  const all = await queryClient.fetchQuery(versionFieldsQuery(versionId))
  const fields = all
    .filter((field) => field.visible !== false && field.name.trim() !== '')
    .slice(0, MAX_CHART_FIELDS)
    .map((field) => ({ name: field.name, dtype: field.dtype }))
  return { versionId, datasetName: dataset.name, fields }
}

/** 选中 / 第一枚图表 —— `get_chart` 与 `update_chart` 都靠它找默认目标。 */
export function findChartNode(nodes: readonly PageNode[], nodeId?: string): PageNode | undefined {
  if (nodeId) return nodes.find((node) => node.id === nodeId)
  const bridge = getPageBridge()
  const selected = bridge?.getSelection() ?? []
  for (const id of selected) {
    const node = nodes.find((n) => n.id === id && n.kind === 'analysis')
    if (node) return node
  }
  return nodes.find((node) => node.kind === 'analysis')
}

/** 图表的读侧收口：桥里那枚节点 → 完整配置。 */
export function readChartNode(node: PageNode): ChartConfigView {
  return chartConfigView(node.id, nodeLabel(node), node.props as unknown as AnalysisProps)
}
