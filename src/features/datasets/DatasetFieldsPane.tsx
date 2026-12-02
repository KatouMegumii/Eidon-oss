import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { DTYPE_LABEL_FULL } from '../../lib/dtypeLabels'
import { Eye, EyeOff, Search, X } from 'lucide-react'

import { datasetApi, type DatasetField } from '../../lib/datasetApi'
import { firstNonNullValue } from '../../lib/fieldSample'
import { queryKeys } from '../../lib/queryKeys'
import { queryView } from '../../lib/queryView'
import { versionFieldsQuery, versionSampleQuery } from '../../lib/versionQueries'

import { DtypeIcon } from '../../components/DtypeIcon'

import { FieldFormatDialog, type FieldFormatValue } from '../import/index'

import { displayConfigOf } from '../../lib/fieldFormat'
import { groupByRole } from '../../lib/semanticRole'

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

/**
 * 左栏「字段与类型」（2026-10-22，判据 7：渲染进子组件）。
 *
 * 从 `DatasetDetailPage` 搬出来：它自带取数（字段列表 + 一行样例值）、可见性开关、
 * 显示格式编辑（`FieldEditCard` 浮层）。页面对它只有四个 props。
 * 取数走 query（2026-11-04，`lib/versionQueries`）：换版本是另一份，首次读才显示"加载字段…"；
 * 改完之后失效重读，列表一直挂着（不然会卸载、滚动位置跳回顶部）。
 */
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err))

function dtypeLabelFull(dtype: string): string {
  return (DTYPE_LABEL_FULL as Record<string, string>)[dtype] ?? dtype
}

export function FieldsPane({
  versionId,
  activeField,
  onSelectField,
  onChanged,
}: {
  versionId: string
  activeField: string | null
  onSelectField: (name: string) => void
  onChanged: () => void
}) {
  const client = useQueryClient()
  const fieldsQuery = useQuery(versionFieldsQuery(versionId))
  /** Preview rows for the version — the field editor previews with the
   *  first non-null value of each field instead of a static example. */
  const { data: sampleRows } = useQuery(versionSampleQuery(versionId))
  const [query, setQuery] = useState('')
  const [editingField, setEditingField] = useState<DatasetField | null>(null)
  const [validating, setValidating] = useState(false)
  const [validationError, setValidationError] = useState<string | null>(null)
  /** 开关显隐失败的原因；只认出错时的那个版本（换版本就不再显示）。 */
  const [actionError, setActionError] = useState<{ versionId: string; message: string } | null>(
    null,
  )

  const refresh = () => {
    setActionError(null)
    void client.invalidateQueries({ queryKey: queryKeys.versionFields(versionId) })
    // 改了名字的列，样例值要按新名字取
    void client.invalidateQueries({ queryKey: queryKeys.versionSample(versionId) })
  }

  const toggleVisible = async (f: DatasetField) => {
    try {
      await datasetApi.setFieldVisible(f.id, !f.visible)
      onChanged()
      refresh()
    } catch (err) {
      setActionError({ versionId, message: messageOf(err) })
    }
  }

  const submitFormat = async (v: FieldFormatValue) => {
    if (!editingField) return
    setValidationError(null)
    try {
      // When the dtype changed, validate it against the actual stored data
      // before committing — reject if any row can't be cast.
      if (v.dtype !== editingField.dtype) {
        setValidating(true)
        const res = await datasetApi.validateFieldDtype(versionId, editingField.ordinal, v.dtype)
        if (res.invalid_rows > 0) {
          setValidationError(
            `有 ${res.invalid_rows} 行无法转换为 ${dtypeLabelFull(v.dtype)}，已取消保存。请先修正数据或选择其他类型。`,
          )
          setValidating(false)
          return
        }
      }
      if (v.name !== editingField.name) {
        await datasetApi.renameField(editingField.id, v.name)
      }
      if (v.dtype !== editingField.dtype) {
        await datasetApi.setFieldDtype(editingField.id, v.dtype)
      }
      // All display metadata is written through the single shared config
      // command (same shape as the import wizard's field overrides).
      await datasetApi.setFieldDisplayConfig(editingField.id, {
        ...displayConfigOf(v),
      })
      // 角色**不在显示配置里**（它有自己那一列和自己的命令）：单独发，
      // 且只在真的改了的时候发 —— 避免每次保存格式都打一发无意义的 IPC。
      if (v.semantic_role !== (editingField.semantic_role ?? 'auto')) {
        await datasetApi.setFieldRole(editingField.id, v.semantic_role)
      }
      onChanged()
      refresh()
      setEditingField(null)
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : String(err))
    } finally {
      setValidating(false)
    }
  }

  const view = queryView(fieldsQuery, messageOf)
  const error = (actionError?.versionId === versionId ? actionError.message : null) ?? view.error
  const fields = fieldsQuery.data
  if (view.loading) return <p className="preview-empty">加载字段…</p>
  if (error) return <p className="inline-error">{error}</p>
  if (!fields || fields.length === 0) return <p className="preview-empty">暂无字段</p>

  const q = query.trim().toLowerCase()
  const shown = q ? fields.filter((f) => f.name.toLowerCase().includes(q)) : fields
  return (
    <>
      <div className="dataset-detail-fields">
        <div className="dataset-detail-fields__search">
          <Search size={12} className="dataset-detail-fields__search-icon" />
          <input
            className="dataset-detail-fields__search-input"
            placeholder="搜索字段"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="搜索字段"
            spellCheck={false}
          />
          {query && (
            <button
              className="dataset-detail-fields__search-clear"
              aria-label="清除搜索"
              onClick={() => setQuery('')}
            >
              <X size={11} />
            </button>
          )}
        </div>
        <div className="dataset-detail-fields__list">
          {/* 按**角色**分成「维度 / 度量」两段（2026-11-19 用户："维度和度量能不能分组展示啊，
              现在这样不知道谁是谁"）。角色可在字段编辑器里改，见 `semanticRole`。 */}
          {groupByRole(shown).map((group) => (
            <div key={group.role} className="dataset-detail-fields__group">
              <div className="dataset-detail-fields__group-title">{group.label}</div>
              {group.fields.map((f) => (
                <div
                  key={f.id}
                  className={`dataset-detail-field${f.visible ? '' : ' dataset-detail-field--hidden'}${activeField === f.name ? ' dataset-detail-field--active' : ''}`}
                >
                  <button
                    className="dataset-detail-field__row"
                    title="单击选中该列 · 双击编辑字段（名称 / 类型 / 格式）"
                    onClick={() => onSelectField(f.name)}
                    onDoubleClick={() => {
                      setEditingField(f)
                      setValidationError(null)
                    }}
                  >
                    <span
                      className="dataset-detail-field__dtype-icon"
                      data-tooltip={dtypeLabelFull(f.dtype)}
                    >
                      <DtypeIcon dtype={f.dtype} size={12} />
                    </span>
                    <span className="dataset-detail-field__name-text">{f.name}</span>
                  </button>
                  <button
                    className={`dataset-detail-field__toggle${f.visible ? '' : ' dataset-detail-field__toggle--off'}`}
                    title={f.visible ? '隐藏字段（下游不再读取）' : '显示字段'}
                    aria-label={`${f.visible ? '隐藏' : '显示'}字段 ${f.name}`}
                    onClick={() => void toggleVisible(f)}
                  >
                    {f.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                  </button>
                </div>
              ))}
            </div>
          ))}
          {shown.length === 0 && <p className="preview-empty">没有匹配的字段</p>}
        </div>
      </div>

      {/* Unified field editor: name + category (dtype) + display format */}
      {editingField && (
        <FieldFormatDialog
          field={editingField}
          sampleValue={firstNonNullValue(sampleRows, editingField.name)}
          error={validationError}
          busy={validating}
          onSave={(v) => void submitFormat(v)}
          onCancel={() => setEditingField(null)}
        />
      )}
    </>
  )
}
