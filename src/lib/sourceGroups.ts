import type { ModelSourceOption } from './modelApi'

/**
 * 可当来源的版本**按数据集分组**（选择数据源下拉与来源面板的版本 badge 共用这一份）。
 *
 * 为什么需要分组：工作区里一份数据集往往有几个 ready 版本，平铺出来就是"同一个名字重复
 * 好几行"（用户实测："展示每个版本是不是太冗余了，就只展示数据集名称去重就好了"）。
 * 去重之后默认选**最新版本**，要换版本在加进来那行的 badge 上改。
 *
 * "最新"以数据集自己声明的 `latest_version_id` 为准（`latest: true`）；拿不到这个信息
 * （例如加工编辑器传进来的老形状）就退回版本号最大的那个——两条路都不会猜出"v1 比 v3 新"
 * 这种错话。版本号也读不到时按传入顺序取最后一个（列表本身就是按版本顺序来的）。
 */
export interface SourceGroup {
  /** 分组键（数据集 id；没有就退回名字）。 */
  key: string
  datasetName: string
  /** 这份数据集可用的 ready 版本，**版本号大的在前**。 */
  versions: ModelSourceOption[]
  /** 加进来时默认用的那个版本。 */
  latest: ModelSourceOption
}

/** 从 `v3` 这样的标签里读版本号；读不出来就是 `null`（不做猜测）。 */
function versionNumOf(source: ModelSourceOption): number | null {
  if (typeof source.versionNum === 'number' && Number.isFinite(source.versionNum)) {
    return source.versionNum
  }
  const m = /^v(\d+)$/.exec(source.versionLabel.trim())
  return m ? Number(m[1]) : null
}

export function groupModelSources(sources: ModelSourceOption[]): SourceGroup[] {
  const groups: SourceGroup[] = []
  const byKey = new Map<string, SourceGroup>()
  for (const source of sources) {
    const key = source.datasetId ?? source.datasetName
    let group = byKey.get(key)
    if (!group) {
      group = { key, datasetName: source.datasetName, versions: [], latest: source }
      byKey.set(key, group)
      groups.push(group)
    }
    group.versions.push(source)
    // 名字以第一次出现的为准（同一份数据集的名字不会变，取哪个都一样）
  }

  for (const group of groups) {
    group.versions.sort((a, b) => {
      const na = versionNumOf(a)
      const nb = versionNumOf(b)
      if (na === null || nb === null) return 0 // 读不出来就别乱排
      return nb - na
    })
    // 先认数据集声明的 latest；没有就用版本号最大的（拿不到版本号就用列表最后一个）
    group.latest =
      group.versions.find((v) => v.latest) ??
      group.versions.find((v) => versionNumOf(v) !== null) ??
      group.versions[group.versions.length - 1]
  }
  return groups
}

/** 这份数据集里"已经被加进来"的那个版本（没有就是 null）——下拉里的勾与移除都看它。 */
export function addedVersionOf(group: SourceGroup, added: string[]): ModelSourceOption | null {
  return group.versions.find((v) => added.includes(v.versionId)) ?? null
}

/**
 * 按**选中的顺序**取出来源。
 *
 * 顺序不是装饰：它就是 SQL 里的表别名 a/b/c，也决定"谁是主表"（第一个）。以前向导与来源面板
 * 各自用"工作区顺序"过滤，两边一旦不同序，别名与行就会错位（实测：星标说 订单明细、行却写着
 * 会员明细）。所以两边都用这一份。
 */
export function orderedSources(
  sources: ModelSourceOption[],
  selected: string[],
): ModelSourceOption[] {
  const byId = new Map(sources.map((s) => [s.versionId, s]))
  return selected.map((id) => byId.get(id)).filter((s): s is ModelSourceOption => s !== undefined)
}
