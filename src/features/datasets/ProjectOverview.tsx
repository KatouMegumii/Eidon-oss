import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ErrorState } from '../../components/states/ErrorState'
import { usePageActions } from '../../components/layout/usePageActions'
import { useToast } from '../../components/notifications/useToast'
import { useImportCompletion } from '../import/index'
import { useProjects } from '../../hooks/useProjects'
import { useProjectDatasetsState } from './useProjectDatasetsState'
import { useProjectPages, useWorkspaceNavActions } from '../../hooks/useWorkspaceNav'
import { ROUTES } from '../../lib/routeUtils'
import type { ImportSource } from '../../lib/importSources'
import type { DatasetSummary } from '../../lib/datasetApi'
import { AddDatasetModal } from './components/AddDatasetModal'
import { ProjectOverviewPagesSection } from './ProjectOverviewPagesSection'
import { ProjectOverviewSkeleton } from './ProjectOverviewSkeleton'
import { ProjectOverviewDatasetsSection } from './ProjectOverviewDatasetsSection'
import { ProjectPageMenu } from './ProjectPageMenu'
import { ProjectCreateDatasetFlow } from './ProjectCreateDatasetFlow'
import { ProjectTopbarActions } from './ProjectTopbarActions'
import { ProjectUnlinkFlow } from './ProjectUnlinkFlow'

/**
 * Project overview — 项目状态总览。区块顺序：**页面 → 数据集**
 * （原来是"页面 → 分析 → 数据集"，2026-09-22 分析功能整体停用后去掉了中间那一段）。
 *
 * - 每个区块只给"最近的一小撮"，看全部走侧边栏子树或本区块对应的列表页；
 * - 空区块不装样子：写"暂无 X"，并给一个蓝色主按钮把人送到真正的创建动作上；
 * - 「页面」区块接真实页面（P6 第一刀：空白页面）；单击一行进页面编辑器。
 *
 * 2026-10-22（判据 7）：这一页从 456 行收到 ~190 行 —— 两个区块、新建页面菜单、
 * 取消引用弹窗、创建向导浮层各自成文件（向导浮层与数据集列表页**共用**一份）。
 */
export default function ProjectOverview() {
  const { projectId } = useParams<{ projectId: string }>()
  const navigate = useNavigate()
  const { projects, error: projectError, reload: loadProjects } = useProjects()
  const {
    datasets,
    loading: datasetsLoading,
    removeLink,
    reload: loadDatasets,
    onAdd,
    onRemove,
  } = useProjectDatasetsState(projectId)
  const {
    pages: projectPages,
    error: pageListError,
    reload: reloadPages,
  } = useProjectPages(projectId)
  const { createPage } = useWorkspaceNavActions()
  const { notify } = useToast()

  const [showAddModal, setShowAddModal] = useState(false)
  const [showSourcePicker, setShowSourcePicker] = useState(false)
  const [wizardSource, setWizardSource] = useState<ImportSource>('file')
  const [showCreateWizard, setShowCreateWizard] = useState(false)
  const [confirmingUnlink, setConfirmingUnlink] = useState<DatasetSummary | null>(null)
  /** 「新建页面」菜单的位置：谁点开的就贴在谁下面（顶栏按钮 / 空态按钮共用一套）。 */
  /** 「新建页面」菜单的锚点（点开它的那个按钮）；`null` = 关着。 */
  const [pageMenuAnchor, setPageMenuAnchor] = useState<HTMLElement | null>(null)
  const [creatingPage, setCreatingPage] = useState(false)

  // 导入完成 → 自动刷新项目下的数据集列表（状态与行数在导入完成后才变）。
  useImportCompletion(loadDatasets)

  /** 开 / 关「新建页面」菜单：贴在点下的那个按钮下方（放不下由 `Menu` 挪进窗口）。 */
  const openPageMenu = (e: React.MouseEvent<HTMLElement>) => {
    const el = e.currentTarget
    setPageMenuAnchor((prev) => (prev ? null : el))
  }

  const project = projects.find((p) => p.id === projectId)
  const referenced = datasets ?? []
  const loading = datasetsLoading && referenced.length === 0
  const error = projectError && !project ? projectError : null
  const pages = projectPages ?? []

  /**
   * 新建空白页面 → 直接进它的编辑器。名字不传：后端按「未命名页面 N」自动编号
   * （建完立刻改名是页面上的事，不让"起名字"挡在建页面前面）。
   */
  const createBlankPage = async () => {
    if (!projectId || creatingPage) return
    setCreatingPage(true)
    try {
      const page = await createPage(projectId)
      setPageMenuAnchor(null)
      navigate(ROUTES.page(projectId, page.id))
    } catch (err) {
      notify('error', '新建页面失败', err instanceof Error ? err.message : '操作失败')
    } finally {
      setCreatingPage(false)
    }
  }

  usePageActions(
    <ProjectTopbarActions
      menuOpen={pageMenuAnchor !== null}
      project={project}
      onReference={() => setShowAddModal(true)}
      onOpenPageMenu={openPageMenu}
    />,
  )

  if (loading) return <ProjectOverviewSkeleton />
  // 重试是真的去重载（原来是 `onRetry={() => undefined}`：按钮点下去什么都不发生）
  if (error) return <ErrorState message={error} onRetry={loadProjects} />

  return (
    <>
      {/* Context title lives in the topbar (Test1 / 概览) — no duplicate h1. */}
      <ProjectOverviewPagesSection
        pages={pages}
        error={pageListError}
        onRetry={reloadPages}
        onCreatePage={openPageMenu}
        onOpenPage={(pageId) => projectId && navigate(ROUTES.page(projectId, pageId))}
      />

      <ProjectOverviewDatasetsSection
        datasets={referenced}
        onOpen={(datasetId) => navigate(ROUTES.dataset(datasetId, projectId))}
        onUnlink={setConfirmingUnlink}
        onReference={() => setShowAddModal(true)}
      />

      <ProjectPageMenu
        anchor={pageMenuAnchor}
        creating={creatingPage}
        onCreateBlank={() => void createBlankPage()}
        onClose={() => setPageMenuAnchor(null)}
      />

      {/* 引用工作区数据集 · 或跳去全局向导新建一个 */}
      {showAddModal && projectId && (
        <AddDatasetModal
          excluded={referenced.map((d) => d.id)}
          onClose={() => {
            setShowAddModal(false)
            // 关掉选择器时刷新一次引用列表（中途刷会卸载弹窗、丢掉已标记的项）
            loadDatasets()
          }}
          // 直接打 API（不走 store load）：概览不重渲染，弹窗不会被卸载
          onAdd={onAdd}
          onRemove={onRemove}
          onAddNew={() => {
            setShowAddModal(false)
            setShowSourcePicker(true)
          }}
        />
      )}

      <ProjectUnlinkFlow
        dataset={confirmingUnlink}
        projectId={projectId ?? ''}
        removeLink={removeLink}
        onClose={() => setConfirmingUnlink(null)}
      />

      {projectId && (
        <ProjectCreateDatasetFlow
          sourcePickerOpen={showSourcePicker}
          source={showCreateWizard ? wizardSource : null}
          projectId={projectId}
          onPickSource={(src) => {
            setShowAddModal(false)
            setWizardSource(src)
            setShowCreateWizard(true)
          }}
          onBack={() => {
            setShowSourcePicker(false)
            setShowAddModal(true)
          }}
          onCloseWizard={() => setShowCreateWizard(false)}
          onImported={loadDatasets}
          onCreated={(datasetId) => {
            loadDatasets()
            navigate(ROUTES.dataset(datasetId))
          }}
        />
      )}
    </>
  )
}
