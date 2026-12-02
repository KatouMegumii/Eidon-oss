import { useQuery } from '@tanstack/react-query'
import type { ModelSourceOption } from '../lib/modelApi'
import { datasetApi, type DatasetSummary, type DatasetVersion } from '../lib/datasetApi'
import { queryKeys } from '../lib/queryKeys'

/** 一个数据集的版本清单；`null` 表示不用查——来源能由摘要直接推出来。 */
type DatasetVersions = { dataset: DatasetSummary; versions: DatasetVersion[] | null }

/**
 * 能从数据集摘要直接推出的来源；`null` 表示摘要信息不够，必须真查一次版本列表。
 *
 * 依据（Rust 侧的不变量，不是猜的）：
 * - `datasets.latest_version_id` 只在 `finalize_version`（与导入收尾）里被提升，
 *   指向的一定是 **ready** 版本 → `null` 就意味着这个数据集没有 ready 版本，没有可选来源；
 * - ready 版本的 `version_num` 是在 ready 集合上取 `MAX + 1` 连续发的（v1、v2、v3…），
 *   且 ready 版本不可删（只有还在 `creating` 的能被丢弃）。
 *
 * 所以"最新版本号 = 1 且它是 ready"等价于"这个数据集只有一个 ready 版本"，
 * 那一条选项的字段摘要里都齐了；只有 ≥2 个 ready 版本的数据集才需要查。
 */
function inferredSources(d: DatasetSummary): ModelSourceOption[] | null {
  if (d.latest_version_id === null) return []
  if (d.latest_version_num === 1 && d.latest_status === 'ready') {
    return [
      {
        versionId: d.latest_version_id,
        datasetName: d.name,
        versionLabel: 'v1',
        datasetId: d.id,
        versionNum: 1,
        latest: true,
      },
    ]
  }
  return null
}

async function fetchWorkspaceSources(): Promise<ModelSourceOption[]> {
  const all = await datasetApi.listAll()

  const perDataset: DatasetVersions[] = await Promise.all(
    all.map(async (dataset) => {
      // 来源能从摘要推出来的数据集：不发请求。
      if (inferredSources(dataset) !== null) return { dataset, versions: null }
      try {
        return { dataset, versions: await datasetApi.listVersions(dataset.id) }
      } catch {
        // 单个数据集的版本读不到，只少几个可选来源，不影响其它数据集。
        return { dataset, versions: [] as DatasetVersion[] }
      }
    }),
  )

  const found: ModelSourceOption[] = []
  for (const { dataset, versions } of perDataset) {
    if (versions === null) {
      found.push(...(inferredSources(dataset) ?? []))
      continue
    }
    for (const v of versions) {
      if (v.status !== 'ready') continue
      found.push({
        versionId: v.id,
        datasetName: dataset.name,
        versionLabel: `v${v.version_num}`,
        // 选择数据源要按数据集去重、默认选最新：这三样从数据集自己的声明来，不是猜的
        datasetId: dataset.id,
        versionNum: v.version_num,
        latest: dataset.latest_version_id === v.id,
      })
    }
  }
  return found
}

/**
 * 「可当作来源的版本」清单：**工作区里所有数据集的每个 ready 版本**。
 *
 * 为什么要一个 hook：加工编辑器（改一份已有定义）与复合数据集向导（新建一份定义）
 * 回答的是同一个问题——"我能拿哪些数据当输入"。这个清单曾经只沿项目引用关系找，
 * 结果用户只能看到当前数据集。
 *
 * `enabled` 用来控制时机：列表页初次加载不该为它付出代价，打开编辑器/向导时再拉。
 * 拉到之后只对**真有多个 ready 版本**的数据集逐个查版本（见 `inferredSources`）：工作区里绝
 * 大多数数据集只有一个版本，原来是为每一个都发一次 `list_dataset_versions`。
 * 走 TanStack Query（2026-11-04）：原来手写的 `inFlight` 去重与 `alive` 守卫由 query 自带。
 */
export function useWorkspaceModelSources({ enabled }: { enabled: boolean }): {
  sources: ModelSourceOption[] | null
  loading: boolean
  error: string | null
} {
  const query = useQuery({
    queryKey: queryKeys.workspaceModelSources(),
    queryFn: fetchWorkspaceSources,
    enabled,
    // **不留缓存**：新导入一个版本后这份清单必须立刻反映出来，有过期风险的缓存不值得省这一次请求。
    // 同时挂着的多个消费者（加工编辑器 + 复合数据集向导）仍共用同一次请求（query 自带去重）。
    staleTime: 0,
    gcTime: 0,
  })
  const error = query.error
    ? query.error instanceof Error
      ? query.error.message
      : String(query.error)
    : null
  // 读失败就说出来（`error`），清单给空：否则用户会以为工作区里只有他手上这一份数据。
  const sources = query.data ?? (query.isError ? [] : null)
  const loading = query.isFetching

  return { sources, loading, error }
}
