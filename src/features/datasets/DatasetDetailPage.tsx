import { DatasetDetailSkeleton } from '../../components/states/DatasetDetailSkeleton'
import { ErrorState } from '../../components/states/ErrorState'

import { ROUTES } from '../../lib/routeUtils'
import { versionQualityNotes } from '../../lib/quality'

import { DatasetWizardOverlay } from './DatasetWizardOverlay'
import { DatasetDetailDialogs } from './DatasetDetailDialogs'
import { DatasetDetailHeader } from './DatasetDetailHeader'
import { DatasetDetailBody } from './DatasetDetailBody'
import { DatasetDetailTopbar } from './DatasetDetailTopbar'
import { DatasetImportStatus } from './DatasetImportStatus'
import { useDatasetDetail } from './useDatasetDetail'

/**
 * 数据集详情（`/datasets/:datasetId`）— 工作区数据集的唯一资源身份。
 *
 * 布局：
 *   - identity 行 = 版本切换 badge + 来源/更新时间（无导入状态）；
 *   - 名称渲染在 topbar context（数据集 / <名称>），点击名称内联重命名
 *     （有改动才弹二次确认；未修改直接退出，无事发生）；
 *   - actions 注入 topbar：重新导入 / 使用情况 / 删除（复合数据集多一个「加工定义」）；
 *   - 主体是左右分割的数据预览（字段 | 数据），随视口自动填满高度；
 *   - 使用情况弹窗用血缘图谱展示 来源 → 数据集 → 引用项目。
 */
export default function DatasetDetailPage() {
  const detailState = useDatasetDetail()
  const {
    showUsage,
    setShowUsage,
    sourceDetail,
    setSourceDetailLoading,
    setSourceDetail,
    profile,
    confirmingDelete,
    setConfirmingDelete,
    deleting,
    showReimportWizard,
    setShowReimportWizard,
    reimportConfig,
    reimportSource,
    versions,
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
    preview,
    versionSwitcherRef,
    handleDelete,
    fieldsSplitter,
    dwSplitter,
    datasetId,
    detail,
    detailError,
    loadDetail,
    usage,
    loadVersions,
    handleRenameConfirm,
    handleReimport,
  } = detailState

  if (detailError && !detail) {
    return (
      <ErrorState message={detailError} onRetry={() => datasetId && void loadDetail(datasetId)} />
    )
  }

  // Before the detail has loaded (first paint through fetch), show a skeleton
  // that mirrors the real layout — so the wait reads as content loading, not a
  // blank/frozen page.
  if (!detail) return <DatasetDetailSkeleton />

  const readyVersion = selectedVersionId ?? detail.latest_version_id
  const selectedVersion = versions.find((v) => v.id === readyVersion) ?? null
  // Failed/in-progress imports carry no version number (only successful
  // imports get one) — show their status instead of a misleading v0.
  const versionNumLabel = (v: { version_num: number; status: string }) =>
    v.version_num > 0 ? `v${v.version_num}` : v.status === 'failed' ? '导入失败' : '处理中'
  const versionLabel = selectedVersion
    ? versionNumLabel(selectedVersion)
    : detail.latest_version_num != null
      ? `v${detail.latest_version_num}`
      : '尚未导入'

  // Header summary: 行 / 列 / 空值率 — all computed from the real profile.
  const totalNulls = profile ? profile.fields.reduce((a, f) => a + f.null_count, 0) : 0
  const nullRate =
    profile && profile.row_count > 0 && profile.field_count > 0
      ? ((totalNulls / (profile.row_count * profile.field_count)) * 100).toFixed(2)
      : null

  // P5：这个版本"是不是完整数据"——源端截断（落库的来源快照）+ Profile 缺字段。
  const qualityNotes = versionQualityNotes(sourceDetail, profile)

  return (
    <>
      <DatasetDetailTopbar
        detail={detail}
        datasetId={datasetId}
        renaming={renaming}
        setRenaming={setRenaming}
        setConfirmingRename={setConfirmingRename}
        setShowUsage={setShowUsage}
        setSourceDetail={setSourceDetail}
        setSourceDetailLoading={setSourceDetailLoading}
        setConfirmingDelete={setConfirmingDelete}
        onReimport={(src) => void handleReimport(src)}
      />

      <DatasetDetailHeader
        detail={detail}
        versions={versions}
        versionLabel={versionLabel}
        readyVersion={readyVersion}
        versionMenuOpen={versionMenuOpen}
        setVersionMenuOpen={setVersionMenuOpen}
        setSelectedVersionId={setSelectedVersionId}
        versionNumLabel={versionNumLabel}
        versionSwitcherRef={versionSwitcherRef}
        profile={profile}
        nullRate={nullRate}
        qualityNotes={qualityNotes}
      />

      {pendingVersion && (
        <DatasetImportStatus version={pendingVersion} onOpenTasks={() => navigate(ROUTES.tasks)} />
      )}

      <DatasetDetailBody
        preview={preview}
        extra={{ readyVersion, profile, fieldsSplitter, dwSplitter }}
      />

      {detail && (
        <DatasetDetailDialogs
          detail={detail}
          usage={usage}
          sourceDetail={sourceDetail}
          showUsage={showUsage}
          onCloseUsage={() => setShowUsage(false)}
          onOpenProject={(projectId) => {
            setShowUsage(false)
            navigate(`/projects/${projectId}`)
          }}
          confirmingDelete={confirmingDelete}
          deleting={deleting}
          onCancelDelete={() => setConfirmingDelete(false)}
          onConfirmDelete={() => void handleDelete()}
          confirmingRename={confirmingRename}
          onCancelRename={() => {
            setConfirmingRename(null)
            setRenaming(false)
          }}
          onConfirmRename={() => void handleRenameConfirm()}
        />
      )}

      {/* 重新导入：走共享的向导浮层（同一套四分支，只是带上"导入进已有数据集"的参数） */}
      {detail && (
        <DatasetWizardOverlay
          source={showReimportWizard ? reimportSource : null}
          projectId={fromProject ?? undefined}
          existingDatasetId={detail.id}
          initialName={detail.name}
          initialConfig={reimportConfig}
          onClose={() => setShowReimportWizard(false)}
          onImported={() => {
            setShowReimportWizard(false)
            void loadDetail(detail.id)
            void loadVersions(detail.id)
          }}
          onCreated={() => {
            setShowReimportWizard(false)
            void loadDetail(detail.id)
            void loadVersions(detail.id)
          }}
        />
      )}
    </>
  )
}
