import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import {
  qualityDetail,
  qualityLabel,
  sourceLimitNote,
  versionQualityNotes,
  type QualityNote,
} from './quality'
import { QualityBadge } from '../components/quality/QualityBadge'

const rowLimit: QualityNote = {
  code: 'row_limit',
  message: '结果达到行数上限 5000，仅返回前 5000 行',
}
const profileIncomplete: QualityNote = {
  code: 'profile_incomplete',
  message: '有 1 个字段在数据文件中不存在（可能已删除列）：旧列A',
}

describe('quality 标记', () => {
  it('角标文案按代码给出，混在一起就退回通用文案', () => {
    expect(qualityLabel([rowLimit])).toBe('结果已截断')
    expect(qualityLabel([sourceLimitNote()])).toBe('数据源已截断')
    expect(qualityLabel([profileIncomplete])).toBe('Profile 不完整')
    expect(qualityLabel([rowLimit, profileIncomplete])).toBe('数据不完整')
    expect(qualityLabel([])).toBe('数据不完整')
  })

  it('完整说明一行一条', () => {
    expect(qualityDetail([rowLimit, profileIncomplete])).toBe(
      `${rowLimit.message}\n${profileIncomplete.message}`,
    )
  })

  it('源端截断的文案不编造被砍掉的行数', () => {
    const note = sourceLimitNote()
    expect(note.code).toBe('source_limit')
    expect(note.message).not.toMatch(/\d/)
  })

  it('versionQualityNotes 合并"源端截断 + Profile 缺字段"', () => {
    expect(versionQualityNotes(null, null)).toEqual([])
    expect(versionQualityNotes({ source_truncated: false }, { quality: [] })).toEqual([])
    expect(versionQualityNotes({ source_truncated: true }, null)).toEqual([sourceLimitNote()])
    expect(versionQualityNotes(null, { quality: [profileIncomplete] })).toEqual([profileIncomplete])
    expect(
      versionQualityNotes({ source_truncated: true }, { quality: [profileIncomplete] }),
    ).toEqual([sourceLimitNote(), profileIncomplete])
  })
})

describe('QualityBadge', () => {
  it('没有标记时什么都不渲染', () => {
    const { container } = render(<QualityBadge notes={[]} />)
    expect(container).toBeEmptyDOMElement()
    const { container: c2 } = render(<QualityBadge notes={null} />)
    expect(c2).toBeEmptyDOMElement()
  })

  it('渲染短文案 + 完整说明，且不只靠颜色表意', () => {
    render(<QualityBadge notes={[rowLimit]} />)
    const badge = screen.getByRole('note')
    expect(badge).toHaveTextContent('结果已截断')
    expect(badge).toHaveAttribute('title', rowLimit.message)
    expect(badge).toHaveClass('badge', 'badge--amber')
  })
})
