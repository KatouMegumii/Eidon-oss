import { ImportSourcePicker } from '../import/index'
import type { ImportSource } from '../../lib/importSources'
import { DatasetWizardOverlay } from './DatasetWizardOverlay'

/**
 * 数据集列表页的两个"创建"浮层（2026-10-22，判据 7：页面只接线）。
 *
 * 1. 空态那枚「新建数据集」→ 先弹来源选择器；
 * 2. 选定来源 → 弹统一向导（工作区入口，不挂项目）。向导浮层本体是共享件
 *    `DatasetWizardOverlay`（项目概览用的是同一份，别再写第二遍）。
 */
export function DatasetsCreateOverlay({
  sourcePickerOpen,
  wizardSource,
  fromProject,
  onPickSource,
  onCloseSourcePicker,
  onCloseWizard,
  onImported,
  onCreated,
}: {
  sourcePickerOpen: boolean
  /** null = 向导没开。 */
  wizardSource: ImportSource | null
  fromProject: string | null
  onPickSource: (source: ImportSource) => void
  onCloseSourcePicker: () => void
  onCloseWizard: () => void
  onImported: () => void
  onCreated: (datasetId: string) => void
}) {
  return (
    <>
      {sourcePickerOpen && (
        <ImportSourcePicker onSelect={onPickSource} onClose={onCloseSourcePicker} />
      )}

      <DatasetWizardOverlay
        source={wizardSource}
        projectId={fromProject ?? undefined}
        onClose={onCloseWizard}
        onImported={onImported}
        onCreated={onCreated}
      />
    </>
  )
}
