import { chartStyleOf } from '../../lib/chartProps'
import {
  ColorRow,
  NumRow,
  Section,
  SegRow,
  SelectRow,
  SwitchRow,
  TextRow,
  type PageProps,
} from './ChartStyleRows'
import {
  DIGIT_OPTIONS,
  LABEL_POS_OPTIONS,
  LEGEND_POS_OPTIONS,
  TITLE_ALIGN_OPTIONS,
  UNIT_OPTIONS,
  digitsOf,
  digitsPatch,
  styleWriter,
  unitOf,
} from './chartStyleOptions'

/**
 * 样式 ·「标注」页（2026-11-20）：标题 / 图例 / 数据标签 / 数值格式。
 *
 * 「数值格式」是**全图一份**（轴刻度、数据标签、工具提示、表格单元格同一套），
 * 放在这里是因为它说的是"文字怎么显示"，不是几何。单位只留四档，
 * 老页面存过的 `full` / `pct` / `fixN` 读成「自动」，不碰就不改写。
 */
export function ChartStyleAnnotationPage({ spec, onPatch }: PageProps) {
  const style = chartStyleOf(spec)
  const write = styleWriter(spec, onPatch)
  return (
    <>
      <Section title="标题">
        <TextRow
          label="标题"
          value={style.title_text}
          maxLength={80}
          onChange={(v) => write({ title_text: v })}
        />
        <SegRow
          label="对齐"
          value={style.title_align}
          items={TITLE_ALIGN_OPTIONS}
          onChange={(v) => write({ title_align: v })}
        />
        <NumRow
          label="字号"
          value={style.title_size}
          min={11}
          max={30}
          onValue={(v, commit) => write({ title_size: v }, commit)}
        />
        <ColorRow
          label="颜色"
          value={style.title_color}
          onPick={(v, commit) => write({ title_color: v }, commit)}
        />
      </Section>
      <Section title="图例">
        <SwitchRow label="显示图例" checked={style.legend} onChange={(v) => write({ legend: v })} />
        <SegRow
          label="位置"
          value={style.legend_position}
          items={LEGEND_POS_OPTIONS}
          onChange={(v) => write({ legend_position: v })}
        />
        <NumRow
          label="字号"
          value={style.legend_size}
          min={9}
          max={18}
          onValue={(v, commit) => write({ legend_size: v }, commit)}
        />
        <ColorRow
          label="颜色"
          value={style.legend_color}
          onPick={(v, commit) => write({ legend_color: v }, commit)}
        />
      </Section>
      <Section title="数据标签">
        <SwitchRow
          label="显示数值标签"
          checked={style.label}
          onChange={(v) => write({ label: v })}
        />
        <SegRow
          label="位置"
          value={style.label_pos}
          items={LABEL_POS_OPTIONS}
          onChange={(v) => write({ label_pos: v })}
        />
        <NumRow
          label="字号"
          value={style.label_size}
          min={9}
          max={18}
          onValue={(v, commit) => write({ label_size: v }, commit)}
        />
        <ColorRow
          label="颜色"
          value={style.label_color}
          onPick={(v, commit) => write({ label_color: v }, commit)}
        />
      </Section>
      <Section title="数值格式">
        <SelectRow
          label="单位"
          value={unitOf(style)}
          options={UNIT_OPTIONS}
          onChange={(v) => write({ num_format: v as typeof style.num_format })}
        />
        <SelectRow
          label="小数位"
          value={digitsOf(style)}
          options={DIGIT_OPTIONS}
          onChange={(v) => write(digitsPatch(v))}
        />
        <SwitchRow
          label="悬停明细"
          checked={style.tooltip}
          onChange={(v) => write({ tooltip: v })}
        />
      </Section>
    </>
  )
}
