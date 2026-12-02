import { Button } from '../../components/controls/Button'
import { NumberField } from '../../components/controls/NumberField'
import { DEFAULT_CHART_STYLE, chartStyleOf } from '../../lib/chartProps'
import {
  ColorRow,
  NumRow,
  PairNumRow,
  Row,
  Section,
  SegRow,
  SelectRow,
  SwitchRow,
  type PageProps,
} from './ChartStyleRows'
import {
  GRID_DIR_OPTIONS,
  GRID_STYLE_OPTIONS,
  TABLE_DENSITY_OPTIONS,
  TABLE_FORMAT_OPTIONS,
  metricOptions,
  styleWriter,
} from './chartStyleOptions'

/**
 * 样式 ·「外观 / 表格 / 条件」三页（2026-11-20）。
 *
 * 三页都很短，放一个文件里：外观管容器（背景 / 边框 / 圆角 / 内边距）并收一枚恢复默认；
 * 表格管密度与分隔线；条件管表内数值的着色方式。
 */

/** 外观页：容器 + 恢复默认。 */
export function ChartStyleAppearancePage({ spec, onPatch }: PageProps) {
  const style = chartStyleOf(spec)
  const write = styleWriter(spec, onPatch)
  return (
    <>
      <Section title="网格">
        <SwitchRow label="显示网格" checked={style.grid} onChange={(v) => write({ grid: v })} />
        <SegRow
          label="网格方向"
          value={style.grid_direction}
          items={GRID_DIR_OPTIONS}
          onChange={(v) => write({ grid_direction: v })}
        />
        <SegRow
          label="网格线型"
          value={style.grid_style}
          items={GRID_STYLE_OPTIONS}
          onChange={(v) => write({ grid_style: v })}
        />
        <NumRow
          label="网格线宽"
          value={style.grid_width}
          min={1}
          max={4}
          onValue={(v, commit) => write({ grid_width: v }, commit)}
        />
        <ColorRow
          label="网格颜色"
          value={style.grid_color}
          onPick={(v, commit) => write({ grid_color: v }, commit)}
        />
      </Section>
      <Section title="容器">
        <ColorRow
          label="背景"
          value={style.background}
          onPick={(v, commit) => write({ background: v }, commit)}
        />
        <ColorRow
          label="边框颜色"
          value={style.border_color}
          onPick={(v, commit) => write({ border_color: v }, commit)}
        />
        <PairNumRow
          left={{
            label: '边框宽度',
            value: style.border_width,
            min: 0,
            max: 5,
            onValue: (v, commit) => write({ border_width: v }, commit),
          }}
          right={{
            label: '圆角',
            value: style.radius,
            min: 0,
            max: 32,
            onValue: (v, commit) => write({ radius: v }, commit),
          }}
        />
        <NumRow
          label="内边距"
          value={style.padding}
          min={4}
          max={40}
          onValue={(v, commit) => write({ padding: v }, commit)}
        />
      </Section>
      <Button unstyled className="chart-style__reset" onClick={() => write(DEFAULT_CHART_STYLE)}>
        恢复默认样式
      </Button>
    </>
  )
}

/** 表格页：行高 / 字号 / 表头背景 / 隔行底色 / 行分隔线。 */
export function ChartStyleTablePage({ spec, onPatch }: PageProps) {
  const style = chartStyleOf(spec)
  const write = styleWriter(spec, onPatch)
  return (
    <Section title="表格">
      <SegRow
        label="行高"
        value={style.table_density}
        items={TABLE_DENSITY_OPTIONS}
        onChange={(v) => write({ table_density: v })}
      />
      <NumRow
        label="字号"
        value={style.table_font}
        min={10}
        max={18}
        onValue={(v, commit) => write({ table_font: v }, commit)}
      />
      <ColorRow
        label="表头背景"
        value={style.table_header}
        onPick={(v, commit) => write({ table_header: v }, commit)}
      />
      <SwitchRow label="隔行底色" checked={style.stripes} onChange={(v) => write({ stripes: v })} />
      <SwitchRow
        label="行分隔线"
        checked={style.row_lines}
        onChange={(v) => write({ row_lines: v })}
      />
    </Section>
  )
}

/** 条件页：显示方式 / 应用指标 / 强调色 / 阈值（只有阈值着色才出现）。 */
export function ChartStyleFormatPage({ spec, onPatch }: PageProps) {
  const style = chartStyleOf(spec)
  const write = styleWriter(spec, onPatch)
  return (
    <Section title="条件格式">
      <SegRow
        label="显示方式"
        value={style.table_format}
        items={TABLE_FORMAT_OPTIONS}
        onChange={(v) => write({ table_format: v })}
      />
      <SelectRow
        label="应用指标"
        value={style.table_metric}
        options={metricOptions(spec, '全部指标')}
        onChange={(v) => write({ table_metric: v })}
      />
      <ColorRow
        label="强调色"
        value={style.table_accent}
        onPick={(v, commit) => write({ table_accent: v }, commit)}
      />
      {style.table_format === 'threshold' && (
        <Row label="阈值">
          <NumberField
            variant="panel"
            bare
            precision={4}
            ariaLabel="阈值"
            value={style.table_threshold}
            onValue={(v, commit) => write({ table_threshold: v }, commit)}
          />
        </Row>
      )}
    </Section>
  )
}
