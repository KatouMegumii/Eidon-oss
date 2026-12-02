import { useEffect, useMemo, useState } from 'react'
import { Button } from '../../components/controls/Button'
import { Input } from '../../components/controls/Input'
import { Select } from '../../components/controls/Select'
import { Modal } from '../../components/modals/Modal'
import type { ChartCalcField } from '../../lib/pageLayoutApi'
import type { Aggregation } from '../../lib/queryPlan'
import type { PickableField } from './ChartFieldPicker'

/**
 * 新建 / 编辑「自定义维度 / 指标」（2026-11-20）。
 *
 * 一张卡四行：名称 · 计算（方式 + 来源字段）· 分组依据。**没有页签、没有说明段落** ——
 * 每行自己说清楚，缺什么就禁用保存（不在按钮旁边再写一句"请先选字段"）。
 *
 * 计算列是**结构化**的：这里只选"用哪个字段、怎么算、按什么分组"，SQL 由后端
 * （`query_sql::from_expr`）拼成一层派生列 —— 前端永远不提交表达式。
 */
export function ChartCalcFieldDialog({
  open,
  /** 编辑中的那一条；`null` = 新建。 */
  editing,
  /** 可选来源字段（该数据集里的维度 + 指标）。 */
  fields,
  /** 分组依据的候选（只有维度）。 */
  dims,
  onClose,
  onSave,
  onDelete,
}: {
  open: boolean
  editing: ChartCalcField | null
  fields: PickableField[]
  dims: string[]
  onClose: () => void
  onSave: (next: ChartCalcField) => void
  /** 删除这一条定义（从图表上摘掉，不再是候选字段）。 */
  onDelete?: (name: string) => void
}) {
  const [name, setName] = useState('')
  const [agg, setAgg] = useState<Aggregation>('sum')
  const [field, setField] = useState('')
  const [partition, setPartition] = useState('')

  // 每次打开按当前那一条重置（关掉再开不该带着上一次的残留）
  useEffect(() => {
    if (!open) return
    setName(editing?.name ?? nextName(fields))
    setAgg(editing?.agg ?? 'sum')
    setField(editing?.field ?? '')
    setPartition(editing?.partition_by?.[0] ?? '')
  }, [open, editing, fields])

  /**
   * 计算方式只给这五档：**去重计数不在里面** —— 窗口函数不支持 DISTINCT，
   * 后端会直接拒（`计算字段不支持去重计数`），先给一个必然失败的选项只是浪费一轮。
   */
  const aggOptions = useMemo(
    () => [
      { value: 'sum', label: '求和' },
      { value: 'avg', label: '平均值' },
      { value: 'min', label: '最小值' },
      { value: 'max', label: '最大值' },
      { value: 'count', label: '计数' },
    ],
    [],
  )

  // 关着就**什么都不渲染**：Modal 一挂上就带遮罩，留在 DOM 里会把整个右栏挡住（只有 open 时才画）。
  if (!open) return null

  const canSave = name.trim() !== '' && field !== ''

  const save = () => {
    if (!canSave) return
    onSave({
      name: name.trim(),
      field,
      agg,
      partition_by: partition ? [partition] : [],
    })
  }

  return (
    <Modal title={editing ? '编辑字段' : '新建字段'} onClose={onClose}>
      <div className="modal-form">
        <div className="modal-form__field">
          <span className="modal-form__label">名称</span>
          <Input
            aria-label="字段名称"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save()
            }}
          />
        </div>

        <div className="modal-form__field">
          <span className="modal-form__label">计算</span>
          <div className="chart-calc__pair">
            <Select
              ariaLabel="计算方式"
              value={agg}
              options={aggOptions}
              onChange={(v) => setAgg(v as Aggregation)}
            />
            <Select
              ariaLabel="来源字段"
              searchable
              value={field}
              placeholder="选字段"
              options={fields.map((f) => ({ value: f.name, label: f.name }))}
              onChange={setField}
            />
          </div>
        </div>

        <div className="modal-form__field">
          <span className="modal-form__label">分组依据</span>
          <Select
            ariaLabel="分组依据"
            value={partition}
            placeholder="不分组"
            options={[{ value: '', label: '不分组' }, ...dims.map((d) => ({ value: d, label: d }))]}
            onChange={setPartition}
          />
        </div>

        <div className="modal-form__actions">
          {editing && onDelete && (
            <Button
              variant="secondary"
              className="chart-calc__delete"
              onClick={() => onDelete(editing.name)}
            >
              删除
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" disabled={!canSave} onClick={save}>
            保存
          </Button>
        </div>
      </div>
    </Modal>
  )
}

/** 新字段的默认名字：`计算字段N`（N 取第一个没被占用的）。 */
function nextName(fields: PickableField[]): string {
  const used = new Set(fields.map((f) => f.name))
  for (let i = 1; i < 100; i += 1) {
    const name = `计算字段${i}`
    if (!used.has(name)) return name
  }
  return '计算字段'
}
