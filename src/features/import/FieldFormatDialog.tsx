import { FormatEditorForField, type FormattableField } from './FormatEditor'
import type { FieldFormatValue } from '../../lib/fieldFormat'
import { DialogLayer } from '../../components/modals/DialogLayer'

/**
 * 字段格式编辑器的那层壳（2026-10-22，判据 4：一份实现）。
 *
 * `.modal-overlay > .modal.modal--field-format > FormatEditorForField` 这个组合在五个地方
 * 各写了一遍（数据集字段 / 复合数据集 / 查询结果 / 报表 / 新建数据集），
 * 差别只有 `lockDtype` / `error` / `busy` 三个可选参数。抽到这里之后：
 *
 * - Esc / 点遮罩 / 焦点进出只有一份实现（`DialogLayer`，跟 `Modal` 同一层底）；
 * - 里面那层 `stopPropagation` 不用每处再写一遍；
 * - 五个调用点只剩"传字段 + 传 onSave"。
 */
export function FieldFormatDialog({
  field,
  sampleValue,
  lockDtype = false,
  error = null,
  busy = false,
  onSave,
  onCancel,
}: {
  field: FormattableField
  sampleValue?: unknown
  lockDtype?: boolean
  error?: string | null
  busy?: boolean
  onSave: (v: FieldFormatValue) => void
  onCancel: () => void
}) {
  return (
    <DialogLayer
      className="modal modal--field-format"
      onClose={onCancel}
      ariaLabel="字段格式"
      onClick={(e) => e.stopPropagation()}
    >
      <FormatEditorForField
        field={field}
        lockDtype={lockDtype}
        sampleValue={sampleValue}
        error={error}
        busy={busy}
        onSave={onSave}
        onCancel={onCancel}
      />
    </DialogLayer>
  )
}
