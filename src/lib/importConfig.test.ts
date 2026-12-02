import { describe, expect, it } from 'vitest'
import { defaultImportConfig } from './fileIngestApi'

describe('defaultImportConfig', () => {
  it('defaults to header row 1, data from row 2, no field overrides', () => {
    expect(defaultImportConfig()).toEqual({
      header_row: 1,
      data_start_row: 2,
      fields: [],
    })
  })
})
