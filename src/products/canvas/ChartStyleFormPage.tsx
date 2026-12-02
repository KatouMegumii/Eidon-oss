import { chartStyleOf } from '../../lib/chartProps'
import type { ChartSeries } from './chartModel'
import { ChartSeriesEditor } from './ChartSeriesEditor'
import { NumRow, Section, SegRow, SelectRow, SwitchRow, type PageProps } from './ChartStyleRows'
import { DIR_OPTIONS, LINE_SHAPE_OPTIONS, STACK_OPTIONS, styleWriter } from './chartStyleOptions'

/**
 * 样式 ·「图形」页（2026-11-20）。
 *
 * 两张卡：系列（真实列值 × 指标）一张，画法的几何参数一张。
 * 分开是因为它们回答两个问题 —— "有哪些系列" 与 "这一种画法怎么长"；
 * 系列一多时，几何参数还能单独看，不用滚过一屏系列行。
 */
export function ChartStyleFormPage({
  spec,
  onPatch,
  series,
}: PageProps & { series: ChartSeries[] }) {
  const style = chartStyleOf(spec)
  const write = styleWriter(spec, onPatch)
  const hasSeries = series.length > 0 && spec.mark !== 'pie'

  return (
    <>
      {hasSeries && (
        <Section title="图形与系列">
          <ChartSeriesEditor spec={spec} onPatch={onPatch} series={series} mark={spec.mark} />
        </Section>
      )}
      <Section title="图形">
        {spec.mark === 'bar' && (
          <>
            <SegRow
              label="方向"
              value={style.dir}
              items={DIR_OPTIONS}
              onChange={(v) => write({ dir: v })}
            />
            <SegRow
              label="堆叠"
              value={style.stack}
              items={STACK_OPTIONS}
              onChange={(v) => write({ stack: v })}
            />
            <NumRow
              label="柱宽"
              value={style.bar_width}
              min={20}
              max={100}
              onValue={(v, commit) => write({ bar_width: v }, commit)}
            />
            <NumRow
              label="圆角"
              value={style.bar_radius}
              min={0}
              max={16}
              onValue={(v, commit) => write({ bar_radius: v }, commit)}
            />
            <NumRow
              label="系列间距"
              value={style.bar_gap}
              min={0}
              max={30}
              onValue={(v, commit) => write({ bar_gap: v }, commit)}
            />
          </>
        )}
        {spec.mark === 'line' && (
          <>
            <NumRow
              label="线宽"
              value={style.line_width}
              min={1}
              max={8}
              onValue={(v, commit) => write({ line_width: v }, commit)}
            />
            <SwitchRow label="节点" checked={style.points} onChange={(v) => write({ points: v })} />
            <SegRow
              label="连线方式"
              value={style.line_shape}
              items={LINE_SHAPE_OPTIONS}
              onChange={(v) => write({ line_shape: v })}
            />
            <SwitchRow
              label="连接空值"
              checked={style.connect_nulls}
              onChange={(v) => write({ connect_nulls: v })}
            />
          </>
        )}
        {spec.mark === 'area' && (
          <>
            <NumRow
              label="填充透明度"
              value={style.area_opacity}
              min={0}
              max={100}
              onValue={(v, commit) => write({ area_opacity: v }, commit)}
            />
            <NumRow
              label="线宽"
              value={style.area_line_width}
              min={1}
              max={8}
              onValue={(v, commit) => write({ area_line_width: v }, commit)}
            />
            <SegRow
              label="连线方式"
              value={style.line_shape}
              items={LINE_SHAPE_OPTIONS}
              onChange={(v) => write({ line_shape: v })}
            />
            <SwitchRow
              label="连接空值"
              checked={style.connect_nulls}
              onChange={(v) => write({ connect_nulls: v })}
            />
          </>
        )}
        {spec.mark === 'pie' && (
          <>
            <NumRow
              label="内径"
              value={style.donut}
              min={0}
              max={85}
              onValue={(v, commit) => write({ donut: v }, commit)}
            />
            <SelectRow
              label="指标"
              value={style.pie_series}
              options={[
                { value: '', label: '第一个系列' },
                ...series.map((s) => ({ value: s.id, label: s.name })),
              ]}
              onChange={(v) => write({ pie_series: v })}
            />
          </>
        )}
      </Section>
    </>
  )
}
