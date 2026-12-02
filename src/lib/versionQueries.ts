import { datasetApi } from './datasetApi'
import { fileIngestApi } from './fileIngestApi'
import { queryKeys } from './queryKeys'

/**
 * 某个版本的字段与样例行（服务端数据第 5 步，2026-11-04）。
 *
 * 字段这份是**全部字段**（含隐藏的）：数据集详情的字段栏要显示隐藏的那些，加工编辑器的补全只要
 * 可见的 —— 后者在自己那边 `select` 过滤，两边共用一份缓存。字段栏改完名字 / 类型 / 显隐就失效它，
 * 开着的加工编辑器也跟着拿到新字段。
 */
export const versionFieldsQuery = (versionId: string) => ({
  queryKey: queryKeys.versionFields(versionId),
  queryFn: () => datasetApi.listVersionFields(versionId),
})

/** 第一页数据的行（字段编辑框里的"样例值"取每列第一个非空值）。 */
export const versionSampleQuery = (versionId: string) => ({
  queryKey: queryKeys.versionSample(versionId),
  queryFn: async () => (await fileIngestApi.previewVersionData(versionId)).rows,
})
