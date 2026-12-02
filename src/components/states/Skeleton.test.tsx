import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { DatasetDetailSkeleton } from './DatasetDetailSkeleton'
import { DatasetListSkeleton } from './DatasetListSkeleton'

describe('skeleton screens', () => {
  it('detail skeleton renders pulsing placeholders mirroring the detail layout', () => {
    const { container } = render(<DatasetDetailSkeleton />)
    // A real header band + body split, filled with pulsing blocks.
    expect(container.querySelector('.dataset-detail-page-head')).not.toBeNull()
    expect(container.querySelector('.pane-root')).not.toBeNull()
    expect(container.querySelectorAll('.skeleton').length).toBeGreaterThan(0)
  })

  it('list skeleton renders placeholders with 8 table columns (matches the grid)', () => {
    const { container } = render(<DatasetListSkeleton />)
    expect(container.querySelectorAll('.skeleton').length).toBeGreaterThan(0)
    const row = container.querySelector('.dataset-table__row')
    // The .dataset-table--fill grid defines 8 tracks (checkbox + 7 columns).
    expect(row?.children.length).toBe(8)
  })
})
