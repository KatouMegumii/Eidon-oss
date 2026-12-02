import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { QualityBadge } from './QualityBadge'
import type { QualityNote } from '../../lib/quality'

/**
 * 「数据不完整」角标（2026-10-29，交付计划 ③「partial 必须写出来」）。
 *
 * 这条测的不是样式，是**一个承诺**：只要结果不完整，界面上就有一句能读的话，
 * 而且不依赖颜色（`role="note"` + 文案 + 完整说明进 `aria-label`）。
 * 反例就是 P5 之前那种状态：截断了但界面看着像全量。
 */
const note = (code: QualityNote['code'], message: string): QualityNote => ({ code, message })

describe('数据不完整角标', () => {
  it('没有标记就什么都不渲染（不制造噪音）', () => {
    const { container } = render(<QualityBadge notes={null} />)
    expect(container).toBeEmptyDOMElement()
    const { container: empty } = render(<QualityBadge notes={[]} />)
    expect(empty).toBeEmptyDOMElement()
  })

  it('一种原因：文案说清是哪一类，完整说明进 aria-label', () => {
    render(<QualityBadge notes={[note('row_limit', '结果超过 50,000 行上限，已截断')]} />)
    const badge = screen.getByRole('note')
    expect(badge).toHaveTextContent('结果已截断')
    expect(badge).toHaveAttribute('aria-label', '结果超过 50,000 行上限，已截断')
  })

  it('多种原因混在一起：说"数据不完整"，并把每条说明都带上', () => {
    render(
      <QualityBadge
        notes={[note('row_limit', '结果超过上限'), note('source_limit', '数据源按自身上限截断')]}
      />,
    )
    const badge = screen.getByRole('note')
    expect(badge).toHaveTextContent('数据不完整')
    expect(badge.getAttribute('aria-label')).toContain('结果超过上限')
    expect(badge.getAttribute('aria-label')).toContain('数据源按自身上限截断')
  })

  it('后端新增了未知 code 也不会显示成空白', () => {
    render(<QualityBadge notes={[{ code: 'future_code' as QualityNote['code'], message: '' }]} />)
    expect(screen.getByRole('note')).toHaveTextContent('数据不完整')
  })
})
