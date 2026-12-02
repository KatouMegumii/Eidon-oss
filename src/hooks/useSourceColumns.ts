import { useMemo } from 'react'
import { useQueries, type UseQueryResult } from '@tanstack/react-query'
import type { DatasetField } from '../lib/datasetApi'
import { effectiveRole } from '../lib/semanticRole'
import { versionFieldsQuery } from '../lib/versionQueries'

/**
 * 若干版本的**可见字段**（列名 + 类型）。
 *
 * 为什么按需拉、还带缓存：一个复合定义可能引用好几份数据，一次把所有数据集的字段都拉下来
 * 是浪费；而只拉"用户当前选中的那几个版本"（通常 1–2 个）既够用又便宜。每个版本一条 query
 *（2026-11-04 从手写缓存换成 TanStack Query）：挂着期间拿到过的不重复请求。缓存与数据集详情的
 * 字段栏共用（`lib/versionQueries`），字段栏改完显隐 / 名字 / 类型就失效它，这里跟着拿到新的。
 *
 * **类型（dtype）也一起带出来**：界面要用它把"算不了的"拦在前端——文本列不给「求和 / 平均值」
 * （**置灰，不是藏起来**），数值列才给。所以这里返回两份并列的表，一次请求出两份。
 */
export interface SourceColumns {
  /** 版本 id → 可见字段名（顺序 = schema 顺序）。 */
  columns: Record<string, string[]>
  /** 版本 id → 列名 → dtype。**读不到就不在里面**（界面按"不知道就别拦"处理）。 */
  dtypes: Record<string, Record<string, string>>
  /**
   * 版本 id → 列名 → **生效**角色（维度 / 度量）。
   *
   * 2026-11-19 加：图表通道选择器要按角色分组，而角色是**用户可以在数据集里改的**，
   * 不能再拿 dtype 现推（`年份` 是整数但用户设成了维度）。
   * 这里给的是 `effectiveRole` 之后的结论，不是库里的原始三态 —— 调用方不需要知道"自动"这回事。
   */
  roles: Record<string, Record<string, 'dimension' | 'measure'>>
}

const EMPTY: SourceColumns = { columns: {}, dtypes: {}, roles: {} }

const visibleOnly = (fields: DatasetField[]) => fields.filter((f) => f.visible)

/** 拿到的版本才进表；**读失败的不进**（不是 `[]`）：不然这个版本在本次编辑里就像"没有字段"。 */
function combine(versionIds: string[], results: UseQueryResult<DatasetField[]>[]): SourceColumns {
  const columns: Record<string, string[]> = {}
  const dtypes: Record<string, Record<string, string>> = {}
  const roles: Record<string, Record<string, 'dimension' | 'measure'>> = {}
  results.forEach((r, i) => {
    if (!r.data) return
    const id = versionIds[i]
    columns[id] = r.data.map((f) => f.name)
    dtypes[id] = Object.fromEntries(r.data.map((f) => [f.name, f.dtype]))
    roles[id] = Object.fromEntries(r.data.map((f) => [f.name, effectiveRole(f)]))
  })
  return Object.keys(columns).length === 0 ? EMPTY : { columns, dtypes, roles }
}

export function useSourceColumns(versionIds: string[]): SourceColumns {
  const key = versionIds.join('|')
  // 去重：同一个版本出现两次只发一条 query（useQueries 不接受重复 key）
  // eslint-disable-next-line react-hooks/exhaustive-deps -- key 覆盖了 versionIds 的内容变化
  const ids = useMemo(() => [...new Set(versionIds)], [key])
  const results = useQueries({
    queries: ids.map((id) => ({
      // 与数据集详情的字段栏共用一份（那边要全部字段），这里只取可见的
      ...versionFieldsQuery(id),
      select: visibleOnly,
      // 读不到字段不影响编辑：只是少一批补全候选与类型信息，不报错、不阻塞（失败的不进表，见 `combine`）。
      staleTime: Infinity,
      gcTime: 0,
    })),
  })
  const stamp = results.map((r) => r.dataUpdatedAt).join('|')
  // eslint-disable-next-line react-hooks/exhaustive-deps -- stamp 覆盖了每条结果的数据变化
  return useMemo(() => combine(ids, results), [ids, stamp])
}
