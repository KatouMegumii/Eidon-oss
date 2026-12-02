import { useState } from 'react'
import { NumberField } from '../../components/controls/NumberField'
import { Range } from '../../components/controls/Range'
import { chartStyleOf } from '../../lib/chartProps'
import {
  ColorRow,
  NumRow,
  Row,
  Section,
  SegRow,
  SwitchRow,
  TextRow,
  type PageProps,
} from './ChartStyleRows'
import { REF_AXIS_OPTIONS, styleWriter } from './chartStyleOptions'

/**
 * 样式 ·「坐标」页（2026-11-20）：分类轴 / 数值轴 / 网格 / 参考线。
 *
 * 上下限用 4 位小数（`NumberField precision`）：轴范围不该被四舍五入成整数。
 * 成对的 min / max 在前端挡住 `min >= max`：不提交、输入框回退到旧值 ——
 * 比"存进去再在图上悄悄改"诚实。真正生效的范围仍由 `chartScale.axisRange` 兜底。
 */
export function ChartStyleAxisPage({ spec, onPatch }: PageProps) {
  const style = chartStyleOf(spec)
  const write = styleWriter(spec, onPatch)
  const angle = Math.max(-90, Math.min(90, style.x_angle))
  const hasRight = style.series.some((s) => s.axis === 'right')
  return (
    <>
      <Section title="分类轴">
        <SwitchRow
          label="显示分类轴"
          checked={style.x_axis}
          onChange={(v) => write({ x_axis: v })}
        />
        <TextRow
          label="分类轴标题"
          value={style.x_title}
          maxLength={40}
          onChange={(v) => write({ x_title: v })}
        />
        <div className="chart-style__angle">
          <span className="chart-style__angle-label">标签角度</span>
          <div className="chart-style__angle-controls">
            <Range
              min={-90}
              max={90}
              step={1}
              value={angle}
              aria-label="标签角度滑块"
              onChange={(e) => write({ x_angle: Number(e.currentTarget.value) }, false)}
              onPointerUp={(e) => write({ x_angle: Number(e.currentTarget.value) }, true)}
              onBlur={(e) => write({ x_angle: Number(e.currentTarget.value) }, true)}
            />
            <NumberField
              variant="panel"
              bare
              ariaLabel="标签角度"
              min={-90}
              max={90}
              value={angle}
              onValue={(v, commit) => write({ x_angle: v }, commit)}
            />
            <span className="chart-style__degree" aria-hidden="true">
              °
            </span>
          </div>
        </div>
      </Section>
      <Section title="数值轴">
        <SwitchRow
          label="显示数值轴"
          checked={style.y_axis}
          onChange={(v) => write({ y_axis: v })}
        />
        <TextRow
          label="左轴标题"
          value={style.y_title}
          maxLength={40}
          onChange={(v) => write({ y_title: v })}
        />
        <BoundsPair
          minLabel="左轴最小值"
          maxLabel="左轴最大值"
          min={style.y_min}
          max={style.y_max}
          onMin={(v, commit) => write({ y_min: v }, commit)}
          onMax={(v, commit) => write({ y_max: v }, commit)}
          onMinEmpty={() => write({ y_min: null })}
          onMaxEmpty={() => write({ y_max: null })}
        />
        {hasRight && (
          <>
            <TextRow
              label="右轴标题"
              value={style.right_title}
              maxLength={40}
              onChange={(v) => write({ right_title: v })}
            />
            <BoundsPair
              minLabel="右轴最小值"
              maxLabel="右轴最大值"
              min={style.right_min}
              max={style.right_max}
              onMin={(v, commit) => write({ right_min: v }, commit)}
              onMax={(v, commit) => write({ right_max: v }, commit)}
              onMinEmpty={() => write({ right_min: null })}
              onMaxEmpty={() => write({ right_max: null })}
            />
          </>
        )}
        <NumRow
          label="刻度字号"
          value={style.axis_size}
          min={9}
          max={16}
          onValue={(v, commit) => write({ axis_size: v }, commit)}
        />
        <ColorRow
          label="刻度颜色"
          value={style.axis_color}
          onPick={(v, commit) => write({ axis_color: v }, commit)}
        />
      </Section>
      <Section title="参考线">
        <Row label="参考线数值">
          <NumberField
            variant="panel"
            bare
            precision={4}
            ariaLabel="参考线数值"
            value={style.reference_value}
            allowEmpty
            onValue={(v, commit) => write({ reference_value: v }, commit)}
            onEmpty={() => write({ reference_value: null })}
          />
        </Row>
        <TextRow
          label="参考线名称"
          value={style.reference_label}
          maxLength={40}
          onChange={(v) => write({ reference_label: v })}
        />
        <ColorRow
          label="参考线颜色"
          value={style.reference_color}
          onPick={(v, commit) => write({ reference_color: v }, commit)}
        />
        {hasRight && (
          <SegRow
            label="参考线数值轴"
            value={style.reference_axis}
            items={REF_AXIS_OPTIONS}
            onChange={(v) => write({ reference_axis: v })}
          />
        )}
      </Section>
    </>
  )
}

/**
 * 一对上下限：两列小格。填反了就**回退**（`key` 变一下，NumberField 重挂、草稿回到旧值）。
 * 不弹错误文案，避免在面板里长出一排提示。
 */
function BoundsPair({
  minLabel,
  maxLabel,
  min,
  max,
  onMin,
  onMax,
  onMinEmpty,
  onMaxEmpty,
}: {
  minLabel: string
  maxLabel: string
  min: number | null
  max: number | null
  onMin: (v: number, commit: boolean) => void
  onMax: (v: number, commit: boolean) => void
  onMinEmpty: () => void
  onMaxEmpty: () => void
}) {
  return (
    <div className="chart-style__pair">
      <BoundCell
        label={minLabel}
        value={min}
        other={max}
        kind="min"
        onChange={onMin}
        onClear={onMinEmpty}
      />
      <BoundCell
        label={maxLabel}
        value={max}
        other={min}
        kind="max"
        onChange={onMax}
        onClear={onMaxEmpty}
      />
    </div>
  )
}

function BoundCell({
  label,
  value,
  other,
  kind,
  onChange,
  onClear,
}: {
  label: string
  value: number | null
  other: number | null
  kind: 'min' | 'max'
  onChange: (v: number, commit: boolean) => void
  onClear: () => void
}) {
  const [rev, setRev] = useState(0)
  return (
    <label className="chart-style__pair-cell">
      <span>{label}</span>
      <NumberField
        key={rev}
        variant="panel"
        bare
        precision={4}
        ariaLabel={label}
        value={value}
        allowEmpty
        onValue={(v, commit) => {
          const invalid = other !== null && (kind === 'min' ? v >= other : v <= other)
          if (invalid) {
            setRev((n) => n + 1)
            return
          }
          onChange(v, commit)
        }}
        onEmpty={onClear}
      />
    </label>
  )
}
