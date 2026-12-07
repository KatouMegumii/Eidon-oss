import { useNavigate } from 'react-router-dom'
import { Database, Plus } from 'lucide-react'
import { ROUTES } from '../../lib/routeUtils'
import { Button } from '../../components/controls/Button'
import { Input } from '../../components/controls/Input'
import { usePageActions } from '../../components/layout/usePageActions'
import { DatasetListSkeleton } from '../../components/states/DatasetListSkeleton'
import { EmptyState } from '../../components/states/EmptyState'
import { ErrorState } from '../../components/states/ErrorState'
import { DatasetsConfirmDialog } from './DatasetsConfirmDialog'
import { DatasetsCreateOverlay } from './DatasetsCreateOverlay'
import { DatasetsRenameDialog } from './DatasetsRenameDialog'
import { DatasetsTable } from './DatasetsTable'
import { DatasetsTopbarActions } from './DatasetsTopbarActions'
import { useDatasetsPage } from './useDatasetsPage'

/**
 * 全局数据集列表（工作区资产库）。
 *
 * 表格列（从左至右）：选择 / 名称 / 来源 / 导入状态 / 版本 / 字段数 /
 * 行数 / 引用项目 / 更新时间。每行深链到 `/datasets/:datasetId`。
 *
 * 顶部"新建数据集"作为 Page Action 注入 topbar（icon-only 按钮）。
 *
 * 2026-10-22（判据 7）：这一页从 413 行收到 ~70 行 —— 状态在 `useDatasetsPage`，
 * 表格 / 顶栏动作 / 创建浮层 / 确认弹窗各在自己的文件里。
 */
export default function DatasetsPage() {
  const navigate = useNavigate()
  const page = useDatasetsPage()

  usePageActions(
    <DatasetsTopbarActions
      selectionMode={page.selectionMode}
      selectedCount={page.selected.size}
      busy={page.busy}
      onClear={page.clearSelection}
      onArchive={page.confirmArchive}
      onDelete={page.confirmDelete}
      onPickSource={page.pickSource}
    />,
  )

  return (
    <>
      {page.actionError && (
        /* 这一页现在是全宽贴边（page-frame--full 没有内边距），所以这条提示自己补上
           与列表行同一档的左右内边距（sp-4），不然它会贴着窗口边。 */
        <p className="modal-form__error" style={{ margin: '0 var(--sp-4) var(--sp-3)' }}>
          {page.actionError}
        </p>
      )}

      {page.showListSkeleton && <DatasetListSkeleton />}

      {!page.showListSkeleton && page.workspaceError && (
        <ErrorState message={page.workspaceError} onRetry={page.reload} />
      )}

      {!page.showListSkeleton && !page.workspaceError && page.workspace.length === 0 && (
        <EmptyState
          title="还没有数据集"
          description="从 CSV、TSV、JSON、XLSX 文件或粘贴数据创建工作区数据集。"
          icon={<Database size={24} strokeWidth={1.4} />}
          primaryAction={
            <Button variant="primary" onClick={page.openSourcePicker}>
              <Plus size={14} className="btn__icon" />
              新建数据集
            </Button>
          }
        />
      )}

      {!page.showListSkeleton && !page.workspaceError && page.workspace.length > 0 && (
        <div className="datasets-toolbar">
          <Input
            className="datasets-toolbar__search"
            value={page.query}
            onChange={(e) => page.setQuery(e.target.value)}
            placeholder="搜索数据集"
            aria-label="搜索数据集"
          />
        </div>
      )}

      {!page.showListSkeleton &&
        !page.workspaceError &&
        page.workspace.length > 0 &&
        page.filtered.length > 0 && (
          <DatasetsTable
            datasets={page.filtered}
            selected={page.selected}
            allChecked={page.allChecked}
            onToggleAll={page.toggleAll}
            onToggleOne={page.toggleOne}
            onOpen={(id) => navigate(ROUTES.dataset(id))}
            onRename={page.startRename}
            onArchive={page.archiveOne}
            onDelete={page.deleteOne}
          />
        )}

      {!page.showListSkeleton &&
        !page.workspaceError &&
        page.workspace.length > 0 &&
        page.filtered.length === 0 && <p className="datasets-empty">没有匹配的数据集</p>}

      <DatasetsCreateOverlay
        sourcePickerOpen={page.showSourcePicker}
        wizardSource={page.wizardSource}
        fromProject={page.fromProject}
        onPickSource={page.pickSource}
        onCloseSourcePicker={page.closeSourcePicker}
        onCloseWizard={page.closeWizard}
        onImported={page.reload}
        onCreated={(datasetId) => {
          page.reload()
          navigate(ROUTES.dataset(datasetId))
        }}
      />

      {page.renaming && (
        <DatasetsRenameDialog
          name={page.renaming.name}
          busy={page.busy}
          error={page.actionError}
          onCancel={page.cancelRename}
          onConfirm={(name) => void page.submitRename(name)}
        />
      )}

      {page.confirming && (
        <DatasetsConfirmDialog
          kind={page.confirming.kind}
          count={page.confirming.ids.length}
          refCount={page.refCount}
          busy={page.busy}
          error={page.actionError}
          onCancel={page.cancelConfirm}
          onConfirm={() => void page.runConfirm()}
        />
      )}
    </>
  )
}
