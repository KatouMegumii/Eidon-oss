import { ImportSourcePicker } from '../import/index'
import type { ImportSource } from '../../lib/importSources'
import { DatasetWizardOverlay } from './DatasetWizardOverlay'

/**
 * 项目概览里的「新建数据集」两步流程（2026-10-22，判据 7：页面只接线）。
 *
 * 先弹来源选择器，选定来源后再开统一向导（`projectId` 自动关联）。
 * 关掉来源选择器**回到引用弹窗**（`onBack`），而不是直接退回项目页 —— 用户是点了
 * 「引用数据集 → 新增数据集」进来的，那一步不该丢。
 */
export function ProjectCreateDatasetFlow({
  sourcePickerOpen,
  source,
  projectId,
  onPickSource,
  onBack,
  onCloseWizard,
  onImported,
  onCreated,
}: {
  sourcePickerOpen: boolean
  /** null = 向导没开。 */
  source: ImportSource | null
  projectId: string
  onPickSource: (source: ImportSource) => void
  /** 来源选择器被关掉时回到上一层的引用弹窗。 */
  onBack: () => void
  onCloseWizard: () => void
  onImported: () => void
  onCreated: (datasetId: string) => void
}) {
  return (
    <>
      {sourcePickerOpen && <ImportSourcePicker onSelect={onPickSource} onClose={onBack} />}
      <DatasetWizardOverlay
        source={source}
        projectId={projectId}
        onClose={onCloseWizard}
        onImported={onImported}
        onCreated={onCreated}
      />
    </>
  )
}
