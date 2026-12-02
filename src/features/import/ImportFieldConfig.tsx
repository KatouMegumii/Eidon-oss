import type { ImportConfig, TablePreview } from '../../lib/fileIngestApi'
import { DtypeIcon } from '../../components/DtypeIcon'
import { groupByRole } from '../../lib/semanticRole'
import { NumberField } from '../../components/controls/NumberField'
import {
  alignCellClass,
  displayCellValue,
  nullDisplayText,
  valignCellClass,
  wrapCellClass,
} from '../../lib/displayFormat'

/**
 * Shared field configuration UI used by both the file and paste import flows
 * (Step 4 — unified create-dataset wizard). Extracted so the wizard, file
 * dialog and paste dialog never duplicate field-mapping logic.
 */

/** Header-row / data-start-row controls (shared by file and paste). */
export function HeaderRowControls({
  config,
  onHeaderRowChange,
  onDataStartRowChange,
}: {
  config: ImportConfig
  onHeaderRowChange: (row: number) => void
  onDataStartRowChange: (row: number) => void
}) {
  return (
    <>
      <label className="import-config__label">表头行</label>
      <NumberField
        bare
        variant="form"
        className="import-config__num"
        min={1}
        ariaLabel="表头行"
        value={config.header_row ?? 1}
        onValue={onHeaderRowChange}
      />
      <label className="import-config__label">数据起始行</label>
      <NumberField
        bare
        variant="form"
        className="import-config__num"
        min={1}
        ariaLabel="数据起始行"
        value={config.data_start_row ?? 2}
        onValue={onDataStartRowChange}
      />
    </>
  )
}

/** Muted format hint for a field row — only non-default formats are shown
 *  (千分位 / 百分比 / 科学计数), avoiding a second badge next to the dtype icon. */
function formatHint(
  format?: 'plain' | 'thousands' | 'percent' | 'scientific',
  decimals?: number,
): string | null {
  if (!format || format === 'plain') return null
  const dec = decimals != null && decimals >= 0 ? ` · ${decimals} 位` : ''
  switch (format) {
    case 'thousands':
      return '千分位' + dec
    case 'percent':
      return '百分比' + dec
    case 'scientific':
      return '科学计数' + dec
    default:
      return null
  }
}

/**
 * 字段区：**一份实现，所有来源共用**（文件 / 粘贴 / 复合数据集 / 插件来源）。
 *
 * 以前它有两种形态——一种"列名/类型/格式"三列的可编辑表格（复合数据集用过），一种这个徽章列表
 * （另外四个来源）。用户看着两张截图问："你这个复合数据集的第二步还是独立的啊？别的都是图二
 * 这样的，为啥要给复合数据集单独弄一套独立的？" 于是**只剩这一种**：一行一枚类型徽章 + 列名
 * （+ 非默认格式的说明），点一行打开统一的字段编辑器。
 *
 * 类型与格式不是"点得动但改不了"的下拉：`onEdit` 不传就是纯展示（复合数据集就是这样——产物的
 * 类型由那段 SQL 决定、格式也还没有落库的口子，所以那一页没什么可配的，就不假装能配）。
 */
export function SchemaFieldList({
  fields,
  onEdit,
}: {
  fields: TablePreview['schema']
  /** 点一行打开统一的字段编辑器（名称 + 类型 + 格式）。不传 = 只读展示。 */
  onEdit?: (ordinal: number) => void
}) {
  // 按角色分成「维度 / 度量」两段（2026-11-19）。**索引要带进分组**：`onEdit` 收的是
  // 列序号，分组只是换了个排法，序号仍是源表里的那一个。
  const ordinalOf = new Map(fields.map((f, i) => [f, i]))
  return (
    <div className="schema-field-list">
      {groupByRole(fields).map((group) => (
        <div key={group.role} className="schema-field-list__group">
          <div className="schema-field-list__group-title">{group.label}</div>
          {group.fields.map((f) => {
            const i = ordinalOf.get(f) ?? 0
            const hint = formatHint(f.display_format, f.display_decimals)
            const inner = (
              <>
                <span className="schema-table__dtype-icon">
                  <DtypeIcon dtype={f.dtype} />
                </span>
                <span className="schema-field-list__name">{f.name}</span>
                {hint && <span className="schema-field-list__format">{hint}</span>}
              </>
            )
            return onEdit ? (
              <button
                key={`${f.name}-${i}`}
                type="button"
                className="schema-field-list__row"
                onClick={() => onEdit(i)}
                title={`点击设置「${f.name}」的类型与格式`}
              >
                {inner}
              </button>
            ) : (
              <div
                key={`${f.name}-${i}`}
                className="schema-field-list__row schema-field-list__row--static"
              >
                {inner}
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}

/** Read-only data preview table (first N rows). */
/**
 * **按字段格式渲染**的预览表 —— 与 `import/DataPreviewTable` 是**两张不同的表**。
 *
 * 名字原来也叫 `DataPreviewTable`（两个文件同名组件、props 还不一样：这边收 `fields`，
 * 那边收 `columns`），2026-10-14 code review 改名说清区别：这边会把每个字段的
 * 显示格式（千分位 / 百分比 / 日期格式…）套上去，那边只按纯文本渲染。
 * 只有 `ImportWizardSteps` 用它；`CompositeDatasetWizard` 与插件的查询导入用的是那一张。
 */
export function FieldFormatPreviewTable({
  fields,
  rows,
}: {
  fields: TablePreview['schema']
  rows: Record<string, unknown>[]
}) {
  if (rows.length === 0) return <p className="preview-empty">无数据</p>
  return (
    <div className="data-preview-scroll">
      <table className="data-preview-table">
        <thead>
          <tr>
            {fields.map((f) => (
              <th key={f.name} className={alignCellClass(f.display_align, f.dtype)}>
                {f.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {fields.map((f) => (
                <td
                  key={f.name}
                  className={
                    alignCellClass(f.display_align, f.dtype) +
                    valignCellClass(f.display_valign) +
                    wrapCellClass(f)
                  }
                >
                  {row[f.name] === null || row[f.name] === undefined ? (
                    <span className="data-preview-table__null">
                      {nullDisplayText(f.null_display)}
                    </span>
                  ) : (
                    displayCellValue(row[f.name], f)
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
