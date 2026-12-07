import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'

import { useDatasetStore } from '../../store/datasetStore'
import { useAiContextStore } from '../../store/aiContextStore'

import type { ImportSource } from '../../lib/importSources'

import { useDatasetPreviewState } from './useDatasetPreviewState'

import { useToast } from '../../components/notifications/useToast'

import { ROUTES } from '../../lib/routeUtils'
import { AppInvokeError } from '../../lib/invoke'
import { useDatasetDetailQuery } from '../../hooks/useDatasetDetailQuery'
import { useDatasetUsage } from './useDatasetUsage'
import { datasetApi, type DatasetSourceDetail, type DatasetVersion } from '../../lib/datasetApi'
import { fileIngestApi, type ImportConfig, type VersionProfile } from '../../lib/fileIngestApi'

import { isDragGuardActive } from '../../lib/dragGuard'
import { COMMANDS, registerCommand, unregisterCommand } from '../../lib/commands'

import type { SplitterGesture } from '../../components/controls/Splitter'
import { useImportCompletion } from '../import/index'

/**
 * 数据集详情页的全部状态与动作（2026-10-22，判据 7：取数在 hook）。
 *
 * 最后搬出来的一块：路由参数、详情/版本/用量/来源快照的加载、重命名与删除、重新导入、
 * 两条分隔条（共享 `useSplitter`）。预览那半边的界面状态在 `useDatasetPreviewState`。
 *
 * 页面只剩：早返回（错误 / 骨架屏）、派生显示值、四个子组件。
 */
export function useDatasetDetail() {
  const { datasetId } = useParams<{ datasetId: string }>()
  const [searchParams] = useSearchParams()
  const fromProject = searchParams.get('fromProject')
  const navigate = useNavigate()
  const notify = useToast().notify

  const detailQuery = useDatasetDetailQuery(datasetId)
  const detail = detailQuery.data ?? null
  const detailError = detailQuery.error
    ? detailQuery.error instanceof AppInvokeError
      ? detailQuery.error.message
      : '加载数据集失败'
    : null
  // 稳定引用：下面两个 effect 的依赖里有它；每次渲染新建函数会 effect→refetch→渲染 自激
  const refetchDetail = detailQuery.refetch
  const loadDetail = useCallback(
    (_id?: string) => {
      void refetchDetail()
    },
    [refetchDetail],
  )
  // 顶栏标题：把详情页的名字写回 store（外壳只读它，不订阅 query）
  const setDetailName = useDatasetStore((state) => state.setDetailName)
  useEffect(() => {
    setDetailName(detail?.name ?? null)
    return () => setDetailName(null)
  }, [detail?.name, setDetailName])
  const usageQuery = useDatasetUsage(datasetId)
  const usage = usageQuery.data ?? null
  const { deleteDataset, renameDataset } = useDatasetStore()

  const preview = useDatasetPreviewState()
  const { setActiveField, setClearSignal, schemaVersion, split, setSplit, dwWidth, setDwWidth } =
    preview
  const setFocusedVersion = useAiContextStore((s) => s.setFocusedVersion)

  const [showUsage, setShowUsage] = useState(false)
  const [sourceDetail, setSourceDetail] = useState<DatasetSourceDetail | null>(null)
  /** 字段面板选中的字段 → 预览中高亮并滚动到该列。 */
  /** 当前版本的列质量 Profile（驱动列内 Profile 与 header 摘要条）。 */
  const [profile, setProfile] = useState<VersionProfile | null>(null)
  const [, setSourceDetailLoading] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  // 点击页面任意空白 → 取消列选中 + 单元格选中（交互元素除外：
  // 按钮/输入/列头/单元格/字段行/浮层/拖拽手柄等保持原行为）。
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const t = e.target as Element | null
      if (!t || !(t instanceof Element)) return
      // 拖拽（splitter/列宽）刚结束的 click 不再触发取消选中。
      if (isDragGuardActive()) return
      if (
        t.closest(
          'button, input, select, textarea, a, [role="button"], [role="option"], ' +
            '.modal, .modal-overlay, .cell, .col-identity, .preview-col-resize, ' +
            '.dataset-detail-field, [data-splitter], .version-switcher, ' +
            '.cell-ctx-menu, .col-actions-menu, .col-filter-menu, .topbar-icon-btn, ' +
            '.import-source-menu, .cp-hist-tip, .rdg-cell-copied, .dd-summary, .dw-panel, ' +
            // 菜单 portal 到 body（`controls/Menu.tsx`），不在 `.version-switcher` 这些容器里了
            '[role="menu"], [role="listbox"]',
        )
      ) {
        return
      }
      setActiveField(null)
      setClearSignal((n) => n + 1)
    }
    document.addEventListener('click', onDocClick)
    return () => document.removeEventListener('click', onDocClick)
    // 两个 setter 来自 `useDatasetPreviewState`（对象里的稳定 setter），列进依赖是安全的
  }, [setActiveField, setClearSignal])
  const [deleting, setDeleting] = useState(false)
  const [showReimportWizard, setShowReimportWizard] = useState(false)
  const [reimportConfig, setReimportConfig] = useState<ImportConfig | null>(null)
  const [reimportSource, setReimportSource] = useState<ImportSource>('file')

  // Version switcher state.
  const [versions, setVersions] = useState<DatasetVersion[]>([])
  /** 最新一个非 ready 版本（导入中 / 失败）：不进切换器，只用于详情页的状态条。 */
  const [pendingVersion, setPendingVersion] = useState<DatasetVersion | null>(null)
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null)
  const [versionMenuOpen, setVersionMenuOpen] = useState(false)
  const versionSwitcherRef = useRef<HTMLDivElement>(null)

  // Rename state (name lives in the topbar context).
  const [confirmingRename, setConfirmingRename] = useState<string | null>(null)
  // 三个浮层的"关掉这一层"（Esc + 点遮罩）—— 走共享钩子。
  // 删除确认原来写成 `onClick={() => !deleting && …}`：只挡了遮罩点击、没挡 Esc。
  const [renaming, setRenaming] = useState(false)

  // Bumped whenever a field is edited (rename/dtype/visible) so the data
  // preview re-fetches with the updated schema.
  /** 预览头部控件（页面持有，渲染在「数据预览」标题同一行右侧）。 */
  /** 字段面板宽度（%）：拖动条调整，15–70%。去掉类型文字后更窄。 */
  /** Data Wrangler 面板宽度（可拖）。 */
  /** 页面级空白点击信号：递增后 DataVersionPreview 清空单元格选中。 */
  /** 排序/筛选受控状态（数据预览 + 右侧 Data Wrangler 面板共享）。 */
  /** 数据洞察标题行 ⋯ 菜单：选择展示哪些块（数据摘要/筛选器/排序）。 */

  useEffect(() => {
    if (datasetId) {
      void loadDetail(datasetId)
      void loadVersions(datasetId)
    }
  }, [datasetId, loadDetail])

  // 来源快照（P5）：它不只服务血缘弹窗——「数据源截断过」这个事实要显示在数据集
  // 本身上，所以进页面就取，而不是等用户点开"使用情况"。
  useEffect(() => {
    if (!datasetId) return
    let cancelled = false
    datasetApi
      .getSourceDetail(datasetId)
      .then((d) => {
        if (!cancelled) setSourceDetail(d)
      })
      .catch(() => {
        if (!cancelled) setSourceDetail(null)
      })
    return () => {
      cancelled = true
    }
  }, [datasetId])

  // 「重新导入」提交后，新版本要等导入**完成**才存在，所以这里跟着任务终态自动
  // 重载详情/版本/使用情况——以前必须退出去再进来才看得到新版本。
  useImportCompletion(
    () => {
      if (!datasetId) return
      void loadDetail(datasetId)
      void loadVersions(datasetId)
    },
    { datasetId },
  )

  // Reset the version selection whenever the dataset changes — the previous
  // dataset's version id must never leak into the new dataset's switcher.
  useEffect(() => {
    setSelectedVersionId(null)
    setVersionMenuOpen(false)
  }, [datasetId])

  // Fetch the per-column quality profile for the currently selected version —
  // drives the header summary strip and the in-column Profile row.
  const readyVersionId = selectedVersionId ?? detail?.latest_version_id ?? null

  // Publish which version is on screen so the AI agent profiles *this* one and
  // not `latest_version_id` (see `store/aiContextStore.ts`).
  useEffect(() => {
    if (!detail) return
    setFocusedVersion(detail.id, readyVersionId)
    return () => setFocusedVersion(detail.id, null)
  }, [detail, readyVersionId, setFocusedVersion])

  useEffect(() => {
    if (!readyVersionId) {
      setProfile(null)
      return
    }
    let cancelled = false
    fileIngestApi
      .profileVersion(readyVersionId)
      .then((p) => {
        if (!cancelled) setProfile(p)
      })
      .catch(() => {
        if (!cancelled) setProfile(null)
      })
    return () => {
      cancelled = true
    }
  }, [readyVersionId, schemaVersion])

  async function loadVersions(id: string) {
    try {
      // Only READY versions are switchable (they're the only ones with data).
      // `creating` versions are in-flight placeholders and must not appear in
      // the switcher (a cancelled import leaves them behind, which previously
      // surfaced as phantom "v2 处理中" entries).
      const all = await datasetApi.listVersions(id)
      const list = all.filter((v) => v.status === 'ready')
      setVersions(list)
      // 导入中 / 失败的版本留在详情页顶部当状态条：用户刚导入完被带到这里时，
      // 不能让他看到「尚未导入」或者旧版本却不知道后台还在跑。
      setPendingVersion(
        [...all]
          .filter((v) => v.status !== 'ready')
          .sort((a, b) => b.version_num - a.version_num)[0] ?? null,
      )
      const latest = list[0] ?? null
      setSelectedVersionId((prev) => prev ?? latest?.id ?? null)
    } catch {
      // 无版本信息——保持现状，预览回退到 detail.latest_version_id。
    }
  }

  // Register the Refresh command (Phase 2): this page owns the real
  // behavior — reload the current dataset detail.
  useEffect(() => {
    if (!datasetId) return
    registerCommand({
      id: COMMANDS.refresh,
      label: '刷新',
      run: () => {
        void loadDetail(datasetId)
        void loadVersions(datasetId)
      },
    })
    return () => unregisterCommand(COMMANDS.refresh)
  }, [datasetId, loadDetail])

  async function handleRenameConfirm() {
    if (!detail || !datasetId || confirmingRename == null) return
    const newName = confirmingRename.trim()
    if (!newName || newName === detail.name) {
      setConfirmingRename(null)
      setRenaming(false)
      return
    }
    try {
      await renameDataset(datasetId, newName)
      await loadDetail(datasetId)
      setConfirmingRename(null)
      setRenaming(false)
    } catch (err) {
      notify('error', '重命名失败', err instanceof Error ? err.message : '操作失败')
      setConfirmingRename(null)
    }
  }

  // 重新导入：复用统一新建向导（可重新走 来源→配置→预览→确认 流程），
  // 在现有数据集上开一个新版本；来源由 actions 下拉选择，配置预填。
  async function handleReimport(source: ImportSource) {
    if (!detail || !datasetId) return
    try {
      setReimportConfig(await fileIngestApi.getImportConfig(detail.id))
    } catch {
      setReimportConfig(null)
    }
    setReimportSource(source)
    setShowReimportWizard(true)
  }

  const handleDelete = async () => {
    if (!detail || !datasetId) return
    setDeleting(true)
    try {
      await deleteDataset(detail.id)
      navigate(ROUTES.datasets)
    } catch (err) {
      notify('error', '删除失败', err instanceof Error ? err.message : '操作失败')
      setConfirmingDelete(false)
    } finally {
      setDeleting(false)
    }
  }

  // 数据预览 ↔ Data Wrangler 之间的拖动条（调右侧面板宽度）。
  /**
   * 两条分隔条现在只在这里给**手势配置**，渲染交给 `<Splitter/>`（2026-11-03）。
   *
   * 为什么配置留在 hook 里：夹取边界（`clampFields` / `clampDw`）是本页的布局知识，
   * 原语不该猜；而"怎么拖、怎么按键、拖动期锁什么"是全仓一份，在组件里。
   * 之前这里返回的是 `useSplitter` 的四个 handler，页面再把它们摊到 `<div>` 上 ——
   * 每个调用点都重抄一遍 `role`/`aria`/`--on` 的接线，正是 §10 的 C 档要收掉的东西。
   */
  const clampFields = (n: number) => Math.min(380, Math.max(180, n))
  const clampDw = (n: number) => Math.min(440, Math.max(280, n))
  const fieldsSplitter: SplitterGesture = {
    axis: 'col',
    // 条在字段栏的**右边缘**：往右拖 = 字段栏变宽（与默认相反）
    invert: true,
    value: split,
    onChange: (n) => setSplit(clampFields(n)),
    min: 180,
    homeValue: 240,
    step: 8,
  }
  const dwSplitter: SplitterGesture = {
    axis: 'col',
    value: dwWidth,
    onChange: (n) => setDwWidth(clampDw(n)),
    min: 280,
    homeValue: 300,
    step: 8,
  }

  return {
    setSourceDetailLoading,
    showUsage,
    setShowUsage,
    sourceDetail,
    setSourceDetail,
    profile,
    setProfile,
    confirmingDelete,
    setConfirmingDelete,
    deleting,
    setDeleting,
    showReimportWizard,
    setShowReimportWizard,
    reimportConfig,
    setReimportConfig,
    reimportSource,
    setReimportSource,
    versions,
    setVersions,
    pendingVersion,
    selectedVersionId,
    setSelectedVersionId,
    versionMenuOpen,
    setVersionMenuOpen,
    confirmingRename,
    setConfirmingRename,
    renaming,
    setRenaming,
    fromProject,
    navigate,
    notify,
    preview,
    setFocusedVersion,
    versionSwitcherRef,
    readyVersionId,
    handleDelete,
    clampFields,
    clampDw,
    fieldsSplitter,
    dwSplitter,
    datasetId,
    detail,
    detailError,
    loadDetail,
    usage,
    deleteDataset,
    renameDataset,
    setActiveField,
    setClearSignal,
    schemaVersion,
    split,
    setSplit,
    dwWidth,
    setDwWidth,
    loadVersions,
    handleRenameConfirm,
    handleReimport,
  }
}
