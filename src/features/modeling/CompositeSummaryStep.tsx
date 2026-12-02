import { ImportSummaryRow } from '../import/index'
import { Input } from '../../components/controls/Input'

/**
 * 复合数据集的第 3 步（确认页）：与另外四个来源**同一页** ——
 * `.wizard__summary` 的摘要行 + 同一个名称输入框，不自己发明版式。
 *
 * 从 `CompositeDatasetWizard.tsx` 拆出（2026-10-22，大文件拆分第 4 刀）。
 * 做成"哑组件"：来源、规模、字段计数都由调用方算好传进来 —— 这样它不依赖
 * 向导内部那些 preview/字段状态，也能单独测。
 */
export interface CompositeSummarySource {
  /** SQL 里的别名（`ls` / `m`）。 */
  alias: string
  datasetName: string
  versionLabel: string
  /** `<li key>` 用，稳定即可。 */
  versionId: string
}

export function CompositeSummaryStep({
  name,
  onNameChange,
  sources,
  scale,
  outputFieldCount,
  renamed,
  dropped,
  addedToProject,
  warning,
}: {
  name: string
  onNameChange: (next: string) => void
  sources: CompositeSummarySource[]
  /** `12,345 行 · 8 列`；还没预览过就是 null（那一行不显示）。 */
  scale: string | null
  outputFieldCount: number
  /** 改名 / 去掉的字段数：动过才补一句（没动过不写"我没改什么"）。 */
  renamed: number
  dropped: number
  /** 建好之后是否自动加进当前项目。 */
  addedToProject: boolean
  warning: string | null
}) {
  return (
    <div className="file-import-dialog__body">
      <div className="wizard__summary">
        <ImportSummaryRow label="数据集名称">
          <Input
            variant="form"

            value={name}
            maxLength={80}
            aria-label="数据集名称"
            placeholder="例：订单 × 会员"
            onChange={(e) => onNameChange(e.target.value)}
          />
        </ImportSummaryRow>
        <ImportSummaryRow label="来源">
          <ul className="wizard__summary-list">
            {sources.map((s) => (
              <li key={s.versionId}>
                <code>{s.alias}</code> → {s.datasetName} · {s.versionLabel}
              </li>
            ))}
          </ul>
        </ImportSummaryRow>
        {scale && (
          <ImportSummaryRow label="规模">
            <span className="wizard__summary-value">{scale}</span>
          </ImportSummaryRow>
        )}
        <ImportSummaryRow label="输出字段">
          <span className="wizard__summary-value">
            {outputFieldCount} 个
            {renamed + dropped > 0 ? `（改名 ${renamed} 个、去掉 ${dropped} 列）` : ''}
          </span>
        </ImportSummaryRow>
        {addedToProject && (
          <ImportSummaryRow label="建好之后">
            <span className="wizard__summary-value">自动添加到当前项目</span>
          </ImportSummaryRow>
        )}
      </div>

      {warning && <p className="modal-form__warn">{warning}</p>}
    </div>
  )
}
