import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithQuery } from '../../test/renderWithQuery.testkit'

/**
 * 字段栏的取数走 query 之后（服务端数据第 5 步，2026-11-04）：
 * - 改完显隐，列表一直挂着重读（不闪"加载字段…"，滚动位置不丢）；
 * - 与加工编辑器的 `useSourceColumns` 共用一份字段缓存：只发一次请求，改完那边也跟着变。
 */

vi.mock('../../lib/datasetApi', () => ({
  datasetApi: { listVersionFields: vi.fn(), setFieldVisible: vi.fn() },
}))
vi.mock('../../lib/fileIngestApi', () => ({
  fileIngestApi: { previewVersionData: vi.fn().mockResolvedValue({ fields: [], rows: [] }) },
}))

import { datasetApi, type DatasetField } from '../../lib/datasetApi'
import { useSourceColumns } from '../../hooks/useSourceColumns'
import { FieldsPane } from './DatasetFieldsPane'

const api = vi.mocked(datasetApi)

const field = (name: string, visible: boolean): DatasetField => ({
  id: `${name}-id`,
  version_id: 'v1',
  name,
  dtype: 'string',
  nullable: true,
  ordinal: 0,
  visible,
})

/** 加工编辑器那边看到的可见列。 */
function SourceColumnsProbe() {
  const { columns } = useSourceColumns(['v1'])
  return <p data-testid="probe">{(columns.v1 ?? []).join(',')}</p>
}

function Page() {
  return (
    <>
      <FieldsPane versionId="v1" activeField={null} onSelectField={() => {}} onChanged={() => {}} />
      <SourceColumnsProbe />
    </>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('字段栏 · 取数走 query', () => {
  it('开显隐后重读，列表不卸载；加工编辑器那份跟着变，且两边只发一次请求', async () => {
    let visible = false
    api.listVersionFields.mockImplementation(async () => [
      field('渠道', true),
      field('GMV', visible),
    ])
    api.setFieldVisible.mockImplementation(async () => {
      visible = true
      return field('GMV', true)
    })
    renderWithQuery(<Page />)

    expect(await screen.findByText('GMV')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe('渠道'))
    expect(api.listVersionFields).toHaveBeenCalledTimes(1)

    const list = document.querySelector('.dataset-detail-fields__list')
    await userEvent.click(screen.getByRole('button', { name: '显示字段 GMV' }))

    await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe('渠道,GMV'))
    expect(screen.getByRole('button', { name: '隐藏字段 GMV' })).toBeInTheDocument()
    expect(document.querySelector('.dataset-detail-fields__list')).toBe(list)
    expect(api.listVersionFields).toHaveBeenCalledTimes(2)
  })

  it('读失败如实说', async () => {
    api.listVersionFields.mockRejectedValue(new Error('版本不存在'))
    renderWithQuery(
      <FieldsPane
        versionId="v1"
        activeField={null}
        onSelectField={() => {}}
        onChanged={() => {}}
      />,
    )
    expect(await screen.findByText('版本不存在')).toBeInTheDocument()
  })
})
