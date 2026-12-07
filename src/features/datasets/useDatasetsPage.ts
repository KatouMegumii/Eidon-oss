import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useWorkspaceDatasets } from './useWorkspaceDatasets'
import { queryKeys } from '../../lib/queryKeys'
import { AppInvokeError } from '../../lib/invoke'
import { useDatasetStore } from '../../store/datasetStore'
import { useImportCompletion } from '../import/index'
import type { ImportSource } from '../../lib/importSources'
import type { DatasetSummary } from '../../lib/datasetApi'

/**
 * 数据集列表页的全部状态（2026-10-22，判据 7：取数在 hook、渲染在子组件）。
 *
 * 从那个 413 行的页面函数里搬出来的：
 * - 取数（`loadWorkspace`）、导入完成后自动刷新；
 * - 「加载中 vs 真的空」的区分（首帧骨架屏，避免闪一下空态）；
 * - 选中集合与全选/单选；
 * - 归档 / 删除的确认态、忙态、错误；
 * - `?create=1` / `?fromProject=` 深链消费。
 *
 * 页面本身只剩"把 props 接给子组件"。
 */
export function useDatasetsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  // 列表数据走 TanStack Query；store 只留"改数据"的动作。
  const queryClient = useQueryClient()
  const workspaceQuery = useWorkspaceDatasets(false)
  const workspace = useMemo(() => workspaceQuery.data ?? [], [workspaceQuery.data])
  const workspaceLoading = workspaceQuery.isPending
  const workspaceError = workspaceQuery.error
    ? workspaceQuery.error instanceof AppInvokeError
      ? workspaceQuery.error.message
      : '加载数据集失败'
    : null
  const invalidateWorkspace = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceDatasets(false) })
  }
  const { archiveDataset, deleteDataset, renameDataset } = useDatasetStore()

  // ?create=1 打开一次创建向导（项目概览「新增数据集」深链）；清掉参数，刷新不会再开。
  // ?fromProject 带上来源项目：从项目里创建的数据集也会自动挂到那个项目。
  const [wizardSource, setWizardSource] = useState<ImportSource | null>(
    searchParams.get('create') === '1' ? 'file' : null,
  )
  const [showSourcePicker, setShowSourcePicker] = useState(false)
  const fromProject = searchParams.get('fromProject')

  // ?new=1：首页「导入数据」直接打开来源选择（空态那套格子），不用再找 + 号。
  // 打开后把参数清掉，刷新 / 后退不会再弹一次。
  useEffect(() => {
    if (searchParams.get('new') !== '1') return
    setShowSourcePicker(true)
    const next = new URLSearchParams(searchParams)
    next.delete('new')
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams])

  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [confirming, setConfirming] = useState<{
    kind: 'archive' | 'delete'
    ids: string[]
  } | null>(null)
  const [renaming, setRenaming] = useState<DatasetSummary | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  // 「工作区还没加载完」≠「加载完了确实空」：只有真的没有数据时才给骨架屏。
  //
  // 判据必须是**有没有数据**，不能是「见过 loading」—— 2026-11-03 用户报
  // "刚启动能看到数据集，切走再切回来就不是了"：切回来时缓存是热的（`staleTime: 30s`），
  // `isPending` 从第一帧起就是 false，`seenLoading` 于是永远不置位 → 骨架屏**永久卡住**。
  // `isPending` 的语义本来就是"还没有任何数据"，所以它单独就够了。
  const showListSkeleton = workspaceLoading

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return workspace
    return workspace.filter((d) => d.name.toLowerCase().includes(q))
  }, [workspace, query])

  const selectedList = useMemo(
    () => workspace.filter((d) => selected.has(d.id)),
    [workspace, selected],
  )
  const selectionMode = selected.size > 0
  const allChecked = filtered.length > 0 && filtered.every((d) => selected.has(d.id))

  /**
   * 待删/待归档数据集关联的项目引用总数（确认弹窗里说明"会自动解除几处"）。
   * 引用在删除时自动解绑，所以这个数只是告知。
   */
  const refCount = confirming
    ? confirming.ids.reduce((sum, id) => {
        const ds = workspace.find((d) => d.id === id)
        return sum + (ds?.reference_count ?? 0)
      }, 0)
    : 0

  // 导入**完成**后刷新：状态 / 来源 / 行数都是完成之后才变的，向导的「下一步」只代表任务已提交。
  useImportCompletion(() => {
    invalidateWorkspace()
  })

  // 向导状态已经用参数种好了，再把这个一次性参数消费掉。
  useEffect(() => {
    if (searchParams.get('create') != null) {
      const next = new URLSearchParams(searchParams)
      next.delete('create')
      next.delete('fromProject')
      setSearchParams(next, { replace: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const toggleAll = () => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (allChecked) {
        for (const d of filtered) next.delete(d.id)
      } else {
        for (const d of filtered) next.add(d.id)
      }
      return next
    })
  }

  const toggleOne = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const runConfirm = async () => {
    if (!confirming) return
    setBusy(true)
    setActionError(null)
    try {
      for (const id of confirming.ids) {
        if (confirming.kind === 'archive') await archiveDataset(id)
        else await deleteDataset(id)
      }
      setSelected(new Set())
      setConfirming(null)
      invalidateWorkspace()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  return {
    workspace,
    workspaceError,
    showListSkeleton,
    reload: () => void workspaceQuery.refetch(),
    // 选中
    selected,
    selectedList,
    selectionMode,
    allChecked,
    toggleAll,
    toggleOne,
    clearSelection: () => setSelected(new Set()),
    // 新建
    wizardSource,
    showSourcePicker,
    fromProject,
    openSourcePicker: () => setShowSourcePicker(true),
    closeSourcePicker: () => setShowSourcePicker(false),
    pickSource: (source: ImportSource) => {
      setWizardSource(source)
      setShowSourcePicker(false)
    },
    closeWizard: () => setWizardSource(null),
    // 搜索
    query,
    setQuery,
    filtered,
    // 归档 / 删除
    confirming,
    confirmArchive: () => setConfirming({ kind: 'archive', ids: selectedList.map((d) => d.id) }),
    confirmDelete: () => setConfirming({ kind: 'delete', ids: selectedList.map((d) => d.id) }),
    archiveOne: (id: string) => setConfirming({ kind: 'archive', ids: [id] }),
    deleteOne: (id: string) => setConfirming({ kind: 'delete', ids: [id] }),
    cancelConfirm: () => setConfirming(null),
    runConfirm,
    // 改名
    renaming,
    startRename: (ds: DatasetSummary) => {
      setActionError(null)
      setRenaming(ds)
    },
    cancelRename: () => {
      setRenaming(null)
      setActionError(null)
    },
    submitRename: async (name: string) => {
      if (!renaming) return
      setBusy(true)
      setActionError(null)
      try {
        await renameDataset(renaming.id, name.trim())
        setRenaming(null)
      } catch (err) {
        setActionError(err instanceof Error ? err.message : '重命名失败')
      } finally {
        setBusy(false)
      }
    },
    refCount,
    busy,
    actionError,
  }
}

export type DatasetsPageState = ReturnType<typeof useDatasetsPage>
