import { Suspense, lazy } from 'react'
import { Modal } from '../../components/modals/Modal'
import { CreateDatasetWizard } from '../import/index'
import { getImportSource } from '../../lib/connectorRegistry'
import { parseImportSource, type ImportSource } from '../../lib/importSources'
import type { ImportConfig } from '../../lib/fileIngestApi'

const CompositeDatasetWizard = lazy(() =>
  import('../modeling/index').then((m) => ({
    default: m.CompositeDatasetWizard,
  })),
)

/**
 * 「创建数据集」向导浮层（2026-10-22，判据 7）。
 *
 * 这段原来在两个页面里**各写了一遍**（工作区数据集列表 / 项目概览）。
 * 现在：连接器来源查注册表（`lib/connectorRegistry`，OS-01），内核只剩复合 / 文件与粘贴两支。
 *
 * 两个细节值得留着：
 * - `modal--wizard` 类在这里**显式挂**，不能只靠 `:has()` —— 弹窗内容懒加载时 `:has()` 会晚一拍，
 *   先闪一个空灰条再跳成全屏；
 * - 关掉浮层走 `Modal` 的 `closeOnEsc`（Esc + 点遮罩同一个开关，见 `DialogLayer`），不是只挡遮罩点击。
 */
export function DatasetWizardOverlay({
  source,
  projectId,
  existingDatasetId,
  initialName,
  initialConfig,
  onClose,
  onImported,
  onCreated,
}: {
  /** null = 没打开。 */
  source: ImportSource | null
  projectId?: string
  /** 重新导入：目标数据集（会新建一个版本，不改已有版本）。 */
  existingDatasetId?: string
  initialName?: string
  initialConfig?: ImportConfig | null
  onClose: () => void
  /** 任务提交后刷新列表（导入真正完成还会由 `useImportCompletion` 再刷一次）。 */
  onImported: () => void
  onCreated: (datasetId: string) => void
}) {
  if (source == null) return null

  const { id, connectionId } = parseImportSource(source)
  const connector = getImportSource(id)
  const wide = connector ? !!connector.wide : id === 'composite'
  // 所有来源统一口径：数据集建好、任务起来 → 关掉浮层 → 宿主带去数据集详情。
  const created = (datasetId: string) => {
    onClose()
    onCreated(datasetId)
  }

  return (
    <Modal
      bare
      ariaLabel="创建数据集"
      onClose={onClose}
      className={`modal--wide${wide ? ' modal--wizard' : ''}`}
    >
      {connector ? (
        <connector.Wizard
          projectId={projectId}
          existingDatasetId={existingDatasetId}
          initialName={initialName}
          initialConfig={initialConfig}
          initialConnectionId={connectionId}
          onClose={onClose}
          onImported={onImported}
          onCreated={created}
        />
      ) : id === 'composite' ? (
        <Suspense fallback={<p className="wizard-loading">正在打开…</p>}>
          <CompositeDatasetWizard projectId={projectId} onClose={onClose} onCreated={created} />
        </Suspense>
      ) : (
        <CreateDatasetWizard
          projectId={projectId}
          existingDatasetId={existingDatasetId}
          initialName={initialName}
          initialConfig={initialConfig ?? undefined}
          initialSource={id === 'paste' ? 'paste' : 'file'}
          onClose={onClose}
          onImportStarted={onImported}
          onCreated={created}
        />
      )}
    </Modal>
  )
}
