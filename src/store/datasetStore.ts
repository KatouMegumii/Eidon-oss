import { create } from 'zustand'
import { datasetApi, type DatasetSummary, type SourceKind } from '../lib/datasetApi'
import { queryClient } from '../lib/queryClient'
import { queryKeys, queryScopes } from '../lib/queryKeys'

interface DatasetStore {
  /** Project-scoped (via links) dataset summaries — for 项目数据 page / DataPanel. */

  /** Workspace-wide dataset list (global datasets page). */

  /** Single-dataset detail (workspace DTO). */
  /** 顶栏标题用：当前详情页数据集的名字（由详情页取到后写回，外壳只读它）。 */
  detailName: string | null
  setDetailName: (name: string | null) => void

  /** Usage/dependency summary for the current detail. */

  createDataset: (
    projectId: string,
    name: string,
    sourceKind: SourceKind,
  ) => Promise<DatasetSummary>
  /** Add an existing workspace dataset to a project (only creates the link). */
  addLink: (projectId: string, datasetId: string, alias?: string | null) => Promise<void>
  /** Remove a project's reference. Returns whether a link existed. */
  removeLink: (projectId: string, datasetId: string) => Promise<boolean>
  /** Rename a workspace dataset, then refresh the workspace list. */
  renameDataset: (datasetId: string, name: string) => Promise<void>
  /** Archive (soft delete) a dataset; hidden from lists, data preserved. */
  archiveDataset: (datasetId: string) => Promise<void>
  /** Permanently delete a dataset — rejected while any project references it. */
  deleteDataset: (datasetId: string) => Promise<void>
}

/**
 * 请求序号（**不进 state**：它只是用来丢弃过期响应，进 state 就会多一轮渲染）。
 *
 * 为什么需要：`load` / `loadWorkspace` / `loadDetail` / `loadUsage` 都是"发出去 → 等回来 →
 * `set`"，没有任何守卫。快速切项目 / 切数据集时，**先发的慢请求后落地**，会把新项目的列表、
 * 或上一个数据集的 detail/usage 写进当前界面，而且还会把 `loading` 置成 false——
 * 界面显示的实体和用户选中/切到的那个对不上，且不报错。
 * 同一个仓库里插件的筛选条早就是这个写法（`seqRef`）。
 */

export const useDatasetStore = create<DatasetStore>((set) => ({
  detailName: null,
  setDetailName: (name) => set({ detailName: name }),

  createDataset: async (projectId, name, sourceKind) => {
    const dataset = await datasetApi.create(projectId, name, sourceKind)
    // 列表由 query 缓存：失效即刷新（原来是把新行 unshift 进 store 数组）
    void queryClient.invalidateQueries({ queryKey: queryKeys.projectDatasets(projectId) })
    return dataset
  },

  addLink: async (projectId, datasetId, alias = null) => {
    await datasetApi.addLink(projectId, datasetId, alias)
    void queryClient.invalidateQueries({ queryKey: queryKeys.projectDatasets(projectId) })
    // 使用情况按数据集分 key：引用变了，所有数据集的使用情况一起失效（前缀见 `queryScopes`）
    void queryClient.invalidateQueries({ queryKey: queryScopes.datasetUsage })
  },

  removeLink: async (projectId, datasetId) => {
    const removed = await datasetApi.removeLink(projectId, datasetId)
    if (removed) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.projectDatasets(projectId) })
      void queryClient.invalidateQueries({ queryKey: queryScopes.datasetUsage })
    }
    return removed
  },

  renameDataset: async (datasetId, name) => {
    await datasetApi.rename(datasetId, name)
    void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceDatasets() })
  },

  archiveDataset: async (datasetId) => {
    await datasetApi.archive(datasetId)
    void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceDatasets() })
    void queryClient.invalidateQueries({ queryKey: queryScopes.projectDatasets })
  },

  deleteDataset: async (datasetId) => {
    await datasetApi.remove(datasetId)
    void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceDatasets() })
    void queryClient.invalidateQueries({ queryKey: queryScopes.projectDatasets })
  },
}))
