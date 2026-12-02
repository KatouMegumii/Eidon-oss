import { createContext, useContext, useState, type ReactNode } from 'react'
import { ColorPicker } from '../../components/controls/ColorPicker'
import { FieldRow } from '../../components/controls/FieldRow'
import { Input } from '../../components/controls/Input'
import { NumberField } from '../../components/controls/NumberField'
import { Select } from '../../components/controls/Select'
import { Switch } from '../../components/controls/Switch'
import { Tabs, type TabItem } from '../../components/controls/Tabs'
import type { AnalysisProps } from '../../lib/chartProps'
import { COLOR_FALLBACK } from './chartStyleOptions'
import { DbIcon, type DbIconName } from './dbIcons'

/**
 * 图表样式面板的行原语（2026-11-20）。
 *
 * 全部是「标签左、控件右」的一行（`FieldRow`）：**section 里只放行**，
 * 视觉密度跟同一栏的「数据 / Top N」一致。控件一律用 `components/controls` 那一套，
 * 不手写第二套下拉 / 开关。
 *
 * `commit` 往下传：取色盘拖动与数字框拖动会连着回调，最后一下才是落定。
 */
export interface PageProps {
  spec: AnalysisProps
  onPatch: (patch: Partial<AnalysisProps>, commit?: boolean) => void
}

/** section 的图标按标题取：标题已经是这一块唯一的"名字"，不再留第二个字段传图标。 */
const SECTION_ICON: Record<string, DbIconName> = {
  图形: 'chart-column',
  图形与系列: 'chart-column',
  系列: 'layers',
  分类轴: 'columns',
  数值轴: 'ruler',
  网格: 'grid',
  参考线: 'trending',
  标题: 'type',
  图例: 'layers',
  数据标签: 'sigma',
  数值格式: 'sigma',
  容器: 'frame',
  表格: 'sheet',
  条件格式: 'sliders',
}

/**
 * section 开合状态放在面板这一层：切分类页时子页会卸载，状态留在外面才不会"一切换就全展开"。
 * 默认展开；不落库（这是查看状态，不是页面数据）。
 */
const SectionStateContext = createContext<{
  closed: ReadonlySet<string>
  toggle: (title: string) => void
} | null>(null)

export function ChartStyleSectionProvider({ children }: { children: ReactNode }) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set())
  const toggle = (title: string) =>
    setClosed((prev) => {
      const next = new Set(prev)
      if (next.has(title)) next.delete(title)
      else next.add(title)
      return next
    })
  return (
    <SectionStateContext.Provider value={{ closed, toggle }}>
      {children}
    </SectionStateContext.Provider>
  )
}

/**
 * 可收起的 section（原型里那套 `details` 卡片）。
 *
 * 默认展开：样式面板第一次打开时所有项都在视野里，不靠"先点开才看得到"。
 * 开合状态由 `ChartStyleSectionProvider` 持有，切分类后保留。
 */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  const state = useContext(SectionStateContext)
  const open = !state?.closed.has(title)
  return (
    <details className="chart-style__section" open={open}>
      <summary
        className="chart-style__title"
        onClick={(event) => {
          event.preventDefault()
          state?.toggle(title)
        }}
      >
        <span className="chart-style__section-icon" aria-hidden="true">
          <DbIcon name={SECTION_ICON[title] ?? 'sliders'} />
        </span>
        <span>{title}</span>
        <DbIcon name="chevron" className="chart-style__chevron" />
      </summary>
      <div className="chart-style__body">{children}</div>
    </details>
  )
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <FieldRow label={label} className="chart-style__row">
      {children}
    </FieldRow>
  )
}

/** 数字行：给了 `onEmpty` 就允许清空（清空 = null，比如轴的上下限）。 */
export function NumRow({
  label,
  value,
  min,
  max,
  onValue,
  onEmpty,
}: {
  label: string
  value: number | null
  min?: number
  max?: number
  onValue: (v: number, commit: boolean) => void
  onEmpty?: () => void
}) {
  return (
    <Row label={label}>
      <NumberField
        variant="panel"
        bare
        ariaLabel={label}
        min={min}
        max={max}
        value={value}
        allowEmpty={Boolean(onEmpty)}
        onValue={onValue}
        onEmpty={onEmpty}
      />
    </Row>
  )
}

/**
 * 一对数字挤在两列里（边框宽度 + 圆角、轴上下限）：标签在上、输入在下的紧凑格。
 * 这是原型里那套 `floating-grid`，比一行一个省一半高度。
 */
export function PairNumRow({
  left,
  right,
}: {
  left: {
    label: string
    value: number | null
    min?: number
    max?: number
    precision?: number
    onValue: (v: number, commit: boolean) => void
    onEmpty?: () => void
  }
  right: {
    label: string
    value: number | null
    min?: number
    max?: number
    precision?: number
    onValue: (v: number, commit: boolean) => void
    onEmpty?: () => void
  }
}) {
  return (
    <div className="chart-style__pair">
      {[left, right].map((field) => (
        <label key={field.label} className="chart-style__pair-cell">
          <span>{field.label}</span>
          <NumberField
            variant="panel"
            bare
            ariaLabel={field.label}
            min={field.min}
            max={field.max}
            precision={field.precision}
            value={field.value}
            allowEmpty={Boolean(field.onEmpty)}
            onValue={field.onValue}
            onEmpty={field.onEmpty}
          />
        </label>
      ))}
    </div>
  )
}

export function SwitchRow({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <Row label={label}>
      <Switch size="sm" label={label} checked={checked} onChange={onChange} />
    </Row>
  )
}

export function TextRow({
  label,
  value,
  maxLength,
  onChange,
}: {
  label: string
  value: string
  maxLength: number
  onChange: (v: string) => void
}) {
  return (
    <Row label={label}>
      <Input
        variant="panel"
        aria-label={label}
        value={value}
        maxLength={maxLength}
        onChange={(e) => onChange(e.target.value)}
      />
    </Row>
  )
}

export function SegRow<T extends string>({
  label,
  value,
  items,
  onChange,
}: {
  label: string
  value: T
  items: readonly TabItem<T>[]
  onChange: (v: T) => void
}) {
  return (
    <Row label={label}>
      <Tabs
        kind="segmented"
        className="segment chart-style__seg"
        ariaLabel={label}
        value={value}
        items={items}
        onChange={onChange}
      />
    </Row>
  )
}

export function SelectRow({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: { value: string; label: string }[]
  onChange: (v: string) => void
}) {
  return (
    <Row label={label}>
      <Select
        variant="panel"
        ariaLabel={label}
        value={value}
        options={options}
        onChange={onChange}
      />
    </Row>
  )
}

export function ColorRow({
  label,
  value,
  onPick,
}: {
  label: string
  value: string
  onPick: (v: string, commit: boolean) => void
}) {
  return (
    <Row label={label}>
      <ColorPicker
        label={label}
        gradient={false}
        value={value || COLOR_FALLBACK}
        className="color-swatch-btn chart-style__color"
        onChange={onPick}
      />
    </Row>
  )
}
