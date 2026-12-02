import { useState } from 'react'
import { Tabs } from '../../components/controls/Tabs'
import { chartStyleOf } from '../../lib/chartProps'
import { useChartModel } from './useChartModel'
import { DbIcon, type DbIconName } from './dbIcons'
import type { AnalysisProps } from '../../lib/chartProps'
import { ChartStyleAnnotationPage } from './ChartStyleAnnotationPage'
import { ChartStyleSectionProvider } from './ChartStyleRows'
import { ChartStyleAxisPage } from './ChartStyleAxisPage'
import { ChartStyleFormPage } from './ChartStyleFormPage'
import {
  ChartStyleAppearancePage,
  ChartStyleFormatPage,
  ChartStyleTablePage,
} from './ChartStyleMiscPages'
import {
  CHART_CATEGORIES,
  PALETTE_OPTIONS,
  TABLE_CATEGORIES,
  stylePatch,
  type StyleCategory,
} from './chartStyleOptions'

/**
 * 图表的「样式」面板（2026-11-20）。
 *
 * 这一层只有三件事：**顶部配色 · 分类一行 · 按分类路由到对应的页**。
 * 每个分类页在 `ChartStyle*Page.tsx` 里，行原语在 `ChartStyleRows.tsx`，
 * 选项与"写整份 style"的口径在 `chartStyleOptions.ts`。
 *
 * 图表类型不在这里（`ChartTypePanel` 仍由 `DashInspector` 挂在上面）；也不嵌第二套 tab ——
 * 分类只占一行。
 */
/** 分类图标：与原型一致，图标先说明这一页放什么。 */
const CATEGORY_ICON: Record<StyleCategory, DbIconName> = {
  form: 'chart-column',
  axis: 'chart-axes',
  annotation: 'type',
  appearance: 'frame',
  table: 'sheet',
  format: 'sliders',
}

export function ChartStylePanel({
  spec,
  onPatch,
}: {
  spec: AnalysisProps
  onPatch: (patch: Partial<AnalysisProps>, commit?: boolean) => void
}) {
  const [picked, setPicked] = useState<StyleCategory>('form')
  const { model } = useChartModel(spec)
  const series = model?.series ?? []
  const categories = spec.mark === 'table' ? TABLE_CATEGORIES : CHART_CATEGORIES
  // 表格 / 非表格换了一组分类：原来选中的那类不在这一组里就落回第一类
  const category = categories.some((c) => c.id === picked) ? picked : categories[0]!.id

  return (
    <ChartStyleSectionProvider>
      <div className="chart-style">
        {spec.mark !== 'table' && <PaletteRow spec={spec} onPatch={onPatch} />}
        <Tabs
          kind="segmented"
          className="chart-style__cats"
          ariaLabel="样式分类"
          items={categories.map((item) => ({
            ...item,
            icon: <DbIcon name={CATEGORY_ICON[item.id] ?? 'sliders'} />,
          }))}
          value={category}
          onChange={setPicked}
        />
        {category === 'form' && (
          <ChartStyleFormPage spec={spec} onPatch={onPatch} series={series} />
        )}
        {category === 'axis' && <ChartStyleAxisPage spec={spec} onPatch={onPatch} />}
        {category === 'annotation' && <ChartStyleAnnotationPage spec={spec} onPatch={onPatch} />}
        {category === 'table' && <ChartStyleTablePage spec={spec} onPatch={onPatch} />}
        {category === 'format' && <ChartStyleFormatPage spec={spec} onPatch={onPatch} />}
        {category === 'appearance' && <ChartStyleAppearancePage spec={spec} onPatch={onPatch} />}
      </div>
    </ChartStyleSectionProvider>
  )
}

/**
 * 顶部配色：三枚色板（每个 6 段色条 + 名字）。
 *
 * 色条背景只有 CSS 变量（`var(--chart-*)` 等，见 `PALETTE_OPTIONS`）：深色 / 浅色
 * 各有一份变量，面板不写死色值。选中 = `aria-pressed` + `.is-on`。
 */
function PaletteRow({
  spec,
  onPatch,
}: {
  spec: AnalysisProps
  onPatch: (patch: Partial<AnalysisProps>, commit?: boolean) => void
}) {
  const style = chartStyleOf(spec)
  return (
    <div className="chart-style__palettes" role="group" aria-label="配色">
      {PALETTE_OPTIONS.map((palette) => {
        const on = style.palette === palette.id
        return (
          <button
            key={palette.id}
            type="button"
            data-palette={palette.id}
            aria-pressed={on}
            aria-label={`配色 ${palette.label}`}
            className={`chart-style__palette${on ? ' is-on' : ''}`}
            onClick={() => onPatch(stylePatch(spec, { palette: palette.id }), true)}
          >
            <span className="chart-style__swatches" aria-hidden="true">
              {palette.swatches.map((token) => (
                <span
                  key={token}
                  className="chart-style__swatch"
                  style={{ background: `var(${token})` }}
                />
              ))}
            </span>
            <span className="chart-style__palette-name">{palette.label}</span>
          </button>
        )
      })}
    </div>
  )
}
