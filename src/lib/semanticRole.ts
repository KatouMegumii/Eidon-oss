import { isNumericDtype } from './displayFormat'

/**
 * 字段角色（维度 / 度量）—— **纯逻辑，不碰 IPC**。
 *
 * 为什么单开一个文件、不塞进 `lib/datasetApi.ts`：那一份被几十个测试整块 mock 掉
 * （`vi.mock('.../datasetApi', () => ({ datasetApi: {...} }))`），把纯函数放进去，
 * 每个 mock 都得跟着补一个导出，否则一改就红一片。角色推断跟网络无关，本来也不属于 API 层。
 */

/**
 * 三态：`auto` = 没设过（由 dtype 推断），另外两个是用户明确设的。
 *
 * 与 Rust `domain::dataset_field::SemanticRole` 一一对应。
 */
export type SemanticRole = 'auto' | 'dimension' | 'measure'

/** 生效角色（只有两态，没有 `auto`）。 */
export type FieldRole = 'dimension' | 'measure'

/**
 * 生效角色：`auto` 按 dtype 推断。
 *
 * 与 Rust `DatasetField::effective_role` **同一口径**：数值型（integer / decimal / float）
 * → 度量，其余 → 维度。两条规则必须一致 —— 后端那条是权威，这里是镜像（数据集页与图表
 * 选择器都靠它分组，不能每次发 IPC 问一遍）。
 */
export function effectiveRole(field: { dtype: string; semantic_role?: SemanticRole }): FieldRole {
  if (field.semantic_role === 'dimension' || field.semantic_role === 'measure') {
    return field.semantic_role
  }
  return isNumericDtype(field.dtype) ? 'measure' : 'dimension'
}

/**
 * 按生效角色分成两组，**各自保持原顺序**（= schema 顺序）。
 *
 * 两个地方要用同一份：数据集详情的字段栏、导入第二步的字段列表。各推一次必然跑偏
 * （一处把文字列排在维度组、另一处按 dtype 排）。空组不返回，调用方直接 map 即可。
 */
export function groupByRole<T extends { dtype: string; semantic_role?: SemanticRole }>(
  fields: T[],
): { role: FieldRole; label: string; fields: T[] }[] {
  const dims: T[] = []
  const measures: T[] = []
  for (const f of fields) {
    if (effectiveRole(f) === 'measure') measures.push(f)
    else dims.push(f)
  }
  const out: { role: FieldRole; label: string; fields: T[] }[] = []
  if (dims.length) out.push({ role: 'dimension', label: '维度', fields: dims })
  if (measures.length) out.push({ role: 'measure', label: '度量', fields: measures })
  return out
}
