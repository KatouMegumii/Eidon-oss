/**
 * 数据集写侧工具（2026-11-20）的契约。
 *
 * 钉住的是"建得对、改得准、失败不装"：
 * ① 复合数据集 = 建定义 → 跑第一版 → **等终态**；跑不起来就把空壳撤掉；
 * ② 粘贴导入走已有的 建数据集 → 开版本 → 起任务 三步，等不到终态就如实说"还在跑"；
 * ③ 改字段的显示格式是**整份**写回（没给的键不能被后端默认值抹掉）；
 * ④ 换类型前拿真实数据试一遍，有转不过的行就整件事作废。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { ImportJob } from '../importJobApi'
import type { DatasetField } from '../datasetApi'
import { queryClient } from '../queryClient'
import { createDatasetTool, type DatasetCreateResult } from './datasetTools'
import {
  updateDatasetFieldTool,
  updateDatasetTool,
  type DatasetUpdateResult,
  type FieldUpdateResult,
} from './datasetEditTools'
import { parseCreateDataset, parseDatasetUpdate } from './datasetEdit'
import { mergeDisplayConfig, parseFieldUpdate } from './datasetFieldEdit'

vi.mock('../datasetApi', () => ({
  datasetApi: {
    create: vi.fn(),
    createWorkspace: vi.fn(),
    createVersion: vi.fn(),
    deleteDatasetWithoutVersions: vi.fn(),
    deleteCreatingVersion: vi.fn(),
    get: vi.fn(),
    rename: vi.fn(),
    archive: vi.fn(),
    addLink: vi.fn(),
    removeLink: vi.fn(),
    listVersionFields: vi.fn(),
    renameField: vi.fn(),
    setFieldDtype: vi.fn(),
    setFieldVisible: vi.fn(),
    setFieldRole: vi.fn(),
    setFieldDisplayConfig: vi.fn(),
    validateFieldDtype: vi.fn(),
  },
}))
vi.mock('../fileIngestApi', () => ({ fileIngestApi: { startPasteImport: vi.fn() } }))
vi.mock('../modelApi', () => ({ modelApi: { createComposite: vi.fn(), run: vi.fn() } }))
vi.mock('../importJobApi', () => ({ importJobApi: { get: vi.fn() } }))
vi.mock('../importJobs', () => ({ importJobs: () => ({ upsert: () => {} }) }))
vi.mock('./currentView', () => ({ currentView: vi.fn() }))

import { datasetApi, type DatasetDetail } from '../datasetApi'
import { fileIngestApi } from '../fileIngestApi'
import { modelApi } from '../modelApi'
import { importJobApi } from '../importJobApi'
import { currentView } from './currentView'

const job = (over: Partial<ImportJob> = {}): ImportJob => ({
  id: 'job1',
  dataset_id: 'ds1',
  version_id: 'v1',
  source_kind: 'derived',
  status: 'running',
  progress: 0,
  current_step: null,
  rows_processed: 0,
  total_rows: null,
  error_code: null,
  error_message: null,
  created_at: '',
  started_at: null,
  finished_at: null,
  cancelled_at: null,
  ...over,
})

const detailFixture = (over: Record<string, unknown> = {}): DatasetDetail =>
  ({
    id: 'ds9',
    name: '宽表',
    source_kind: 'derived',
    latest_version_id: 'v9',
    latest_version_num: 1,
    latest_status: 'ready',
    latest_row_count: 120,
    created_at: '',
    updated_at: '',
    archived: false,
    ...over,
  }) as unknown as DatasetDetail

const fieldFixture = (over: Partial<DatasetField> = {}): DatasetField =>
  ({
    id: 'f1',
    version_id: 'v1',
    name: '金额',
    dtype: 'decimal',
    nullable: true,
    ordinal: 0,
    visible: true,
    display_format: 'plain',
    display_decimals: -1,
    display_thousands: true,
    null_display: '',
    display_align: 'left',
    display_valign: 'top',
    display_max_len: 0,
    display_prefix: '',
    display_suffix: '',
    display_wrap: false,
    display_unit: 'none',
    display_negative: 'minus',
    display_date_format: 'iso',
    display_boolean_style: 'yesno',
    display_boolean_true: '',
    display_boolean_false: '',
    display_as_text: false,
    semantic_role: 'auto',
    ...over,
  }) as DatasetField

const execute = <T>(tool: { execute: (...a: never[]) => Promise<unknown> }, args: unknown) =>
  tool.execute('call-1' as never, args as never) as Promise<{
    content: { text: string }[]
    details: T
  }>

beforeEach(() => {
  vi.clearAllMocks()
  queryClient.clear()
  vi.mocked(currentView).mockReturnValue({ project: { id: 'p1', name: '销售项目' } } as never)
  vi.mocked(datasetApi.deleteDatasetWithoutVersions).mockResolvedValue(undefined)
  vi.mocked(datasetApi.deleteCreatingVersion).mockResolvedValue(undefined)
})

describe('parseCreateDataset —— 两种来源各自的必填项', () => {
  it('默认是 sql；缺 SQL / 缺来源版本都拒', () => {
    expect(() => parseCreateDataset({ name: 'x' })).toThrow(/需要给 sql/)
    expect(() => parseCreateDataset({ name: 'x', sql: 'select 1' })).toThrow(/来源版本/)
    const input = parseCreateDataset({
      name: '宽表',
      sql: 'select * from v1',
      source_version_ids: ['v1'],
    })
    expect(input.source).toBe('sql')
    expect(input.sourceAliases).toEqual([])
  })

  it('别名必须与来源一一对应、且是合法表名', () => {
    expect(() =>
      parseCreateDataset({
        name: 'x',
        sql: 'select 1',
        source_version_ids: ['v1', 'v2'],
        source_aliases: ['a'],
      }),
    ).toThrow(/一一对应/)
    expect(() =>
      parseCreateDataset({
        name: 'x',
        sql: 'select 1',
        source_version_ids: ['v1'],
        source_aliases: ['订单.明细'],
      }),
    ).toThrow(/不合法/)
  })

  it('粘贴导入：必须给 text，分隔符只认三种', () => {
    expect(() => parseCreateDataset({ name: 'x', source: 'paste' })).toThrow(/需要给 text/)
    expect(() =>
      parseCreateDataset({ name: 'x', source: 'paste', text: 'a\tb', delimiter: '|' }),
    ).toThrow(/分隔符|delimiter/)
    const input = parseCreateDataset({
      name: 'x',
      source: 'paste',
      text: 'a,b\n1,2',
      delimiter: ',',
      has_header: false,
    })
    expect(input.hasHeader).toBe(false)
    expect(input.delimiter).toBe(',')
  })
})

describe('parseDatasetUpdate / parseFieldUpdate', () => {
  it('数据集：什么都没给就拒；取消归档没有对应命令', () => {
    expect(() => parseDatasetUpdate({ dataset_id: 'ds1' })).toThrow(/没有要改的项/)
    expect(() => parseDatasetUpdate({ dataset_id: 'ds1', archive: false })).toThrow(/没有要改的项/)
    const parsed = parseDatasetUpdate({ dataset_id: 'ds1', name: '新名字', archive: true })
    expect(parsed.name).toBe('新名字')
    expect(parsed.archive).toBe(true)
  })

  it('字段：dtype / role 白名单，display 只认那几个键', () => {
    expect(() => parseFieldUpdate({ version_id: 'v1', field: '金额', dtype: 'money' })).toThrow(
      /dtype 只能是/,
    )
    expect(() =>
      parseFieldUpdate({ version_id: 'v1', field: '金额', display: { nope: 1 } }),
    ).toThrow(/display\.nope 不认识/)
    const parsed = parseFieldUpdate({
      version_id: 'v1',
      field: '金额',
      display: { format: 'thousands', decimals: 2 },
    })
    expect(parsed.display).toEqual({ format: 'thousands', decimals: 2 })
  })
})

describe('create_dataset —— 建完要等终态', () => {
  it('sql 来源：建定义 → 跑第一版 → 缓存刷新，终态 completed 才算 ready', async () => {
    vi.mocked(modelApi.createComposite).mockResolvedValue({
      dataset: { id: 'ds9', name: '宽表' },
      model: { id: 'm1' },
    } as never)
    vi.mocked(modelApi.run).mockResolvedValue({
      job: job({ status: 'pending', dataset_id: 'ds9', version_id: 'v9' }),
      version_id: 'v9',
    })
    vi.mocked(importJobApi.get).mockResolvedValue(
      job({ status: 'completed', dataset_id: 'ds9', version_id: 'v9', rows_processed: 120 }),
    )
    vi.mocked(datasetApi.get).mockResolvedValue(detailFixture())

    const { details, content } = await execute<DatasetCreateResult>(createDatasetTool, {
      name: '宽表',
      sql: 'select 大区, sum(金额) as 金额 from v1 group by 1',
      source_version_ids: ['v1'],
    })

    expect(modelApi.createComposite).toHaveBeenCalledWith(
      expect.objectContaining({
        name: '宽表',
        sql: expect.stringContaining('select'),
        source_version_ids: ['v1'],
        project_id: 'p1',
      }),
    )
    expect(modelApi.run).toHaveBeenCalledWith('m1')
    expect(details.dataset_id).toBe('ds9')
    expect(details.version_id).toBe('v9')
    expect(details.ready).toBe(true)
    expect(details.row_count).toBe(120)
    // 文本里带数据集 id / 版本 id：下一步建图表直接就能用
    expect(content[0]!.text).toContain('ds9')
  })

  it('第一次物化失败：撤掉空壳，不留下"有定义没数据"的数据集', async () => {
    vi.mocked(modelApi.createComposite).mockResolvedValue({
      dataset: { id: 'ds9', name: '宽表' },
      model: { id: 'm1' },
    } as never)
    vi.mocked(modelApi.run).mockRejectedValue(new Error('物化超时'))

    await expect(
      execute<DatasetCreateResult>(createDatasetTool, {
        name: '宽表',
        sql: 'select * from v1',
        source_version_ids: ['v1'],
      }),
    ).rejects.toThrow(/已撤掉/)
    expect(datasetApi.deleteDatasetWithoutVersions).toHaveBeenCalledWith('ds9')
  })

  it('paste 来源：建数据集 → 开版本 → 起任务，表头按 has_header 定', async () => {
    vi.mocked(datasetApi.create).mockResolvedValue({ id: 'ds8' } as never)
    vi.mocked(datasetApi.createVersion).mockResolvedValue({
      id: 'cv1',
      dataset_id: 'ds8',
      version_num: 1,
      status: 'creating',
      row_count: null,
      file_path: null,
      error_message: null,
      created_at: '',
      ready_at: null,
    })
    vi.mocked(fileIngestApi.startPasteImport).mockResolvedValue(
      job({ status: 'running', dataset_id: 'ds8', version_id: 'cv1' }),
    )
    vi.mocked(importJobApi.get).mockResolvedValue(
      job({ status: 'completed', dataset_id: 'ds8', version_id: 'cv1' }),
    )
    vi.mocked(datasetApi.get).mockResolvedValue(detailFixture({ id: 'ds8', name: '粘贴表' }))

    const { details } = await execute<DatasetCreateResult>(createDatasetTool, {
      name: '粘贴表',
      source: 'paste',
      text: '大区,金额\n华东,10',
      delimiter: ',',
      has_header: false,
    })

    expect(datasetApi.create).toHaveBeenCalledWith('p1', '粘贴表', 'manual')
    expect(datasetApi.createVersion).toHaveBeenCalledWith('ds8', 'p1')
    const config = vi.mocked(fileIngestApi.startPasteImport).mock.calls[0]![4] as Record<
      string,
      unknown
    >
    expect(config['data_start_row']).toBe(1)
    expect(details.dataset_id).toBe('ds8')
    expect(details.ready).toBe(true)
  })
})

describe('update_dataset —— 改名 / 归档 / 挂项目', () => {
  it('三件事都按请求做，并报出实际做了什么', async () => {
    vi.mocked(datasetApi.rename).mockResolvedValue({ id: 'ds1', name: '新名字' })
    vi.mocked(datasetApi.archive).mockResolvedValue(undefined)
    vi.mocked(datasetApi.addLink).mockResolvedValue(undefined)
    vi.mocked(datasetApi.get).mockResolvedValue(
      detailFixture({ id: 'ds1', name: '新名字' }) as never,
    )

    const { details } = await execute<DatasetUpdateResult>(updateDatasetTool, {
      dataset_id: 'ds1',
      name: '新名字',
      archive: true,
      link: 'add',
    })

    expect(datasetApi.rename).toHaveBeenCalledWith('ds1', '新名字')
    expect(datasetApi.archive).toHaveBeenCalledWith('ds1')
    expect(datasetApi.addLink).toHaveBeenCalledWith('p1', 'ds1')
    expect(details.applied).toHaveLength(3)
    expect(details.name).toBe('新名字')
  })

  it('不在任何项目里时要链接就拒（不去猜一个项目）', async () => {
    vi.mocked(currentView).mockReturnValue({ project: null } as never)
    await expect(
      execute<DatasetUpdateResult>(updateDatasetTool, { dataset_id: 'ds1', link: 'add' }),
    ).rejects.toThrow(/哪个项目/)
  })
})

describe('update_dataset_field —— 整份显示配置 + 换类型先试数据', () => {
  it('改名 + 显示格式：没给的显示键保持原值（不能被默认值抹掉）', async () => {
    const target = fieldFixture({ name: '金额', display_align: 'left', null_display: '-' })
    vi.mocked(datasetApi.listVersionFields).mockResolvedValue([target])
    vi.mocked(datasetApi.renameField).mockResolvedValue(target)
    vi.mocked(datasetApi.setFieldDisplayConfig).mockResolvedValue(target)

    const { details } = await execute<FieldUpdateResult>(updateDatasetFieldTool, {
      version_id: 'v1',
      field: '金额',
      name: '销售额',
      display: { format: 'thousands', decimals: 2 },
    })

    expect(datasetApi.renameField).toHaveBeenCalledWith('f1', '销售额')
    const config = vi.mocked(datasetApi.setFieldDisplayConfig).mock
      .calls[0]![1] as unknown as Record<string, unknown>
    expect(config['display_format']).toBe('thousands')
    expect(config['display_decimals']).toBe(2)
    // 用户以前配的这两项必须原样带回去
    expect(config['display_align']).toBe('left')
    expect(config['null_display']).toBe('-')
    expect(details.applied.join()).toContain('改名为')
  })

  it('换类型有转不过的行：整件事作废，一个写调用都不发', async () => {
    vi.mocked(datasetApi.listVersionFields).mockResolvedValue([fieldFixture()])
    vi.mocked(datasetApi.validateFieldDtype).mockResolvedValue({ invalid_rows: 3 })

    await expect(
      execute<FieldUpdateResult>(updateDatasetFieldTool, {
        version_id: 'v1',
        field: '金额',
        dtype: 'integer',
      }),
    ).rejects.toThrow(/3 行转不成 integer/)
    expect(datasetApi.setFieldDtype).not.toHaveBeenCalled()
    expect(datasetApi.renameField).not.toHaveBeenCalled()
  })

  it('字段名对不上就如实说（不猜一个相近的）', async () => {
    vi.mocked(datasetApi.listVersionFields).mockResolvedValue([fieldFixture()])
    await expect(
      execute<FieldUpdateResult>(updateDatasetFieldTool, {
        version_id: 'v1',
        field: '毛利',
        visible: false,
      }),
    ).rejects.toThrow(/没有字段「毛利」/)
  })
})

describe('mergeDisplayConfig', () => {
  it('只覆盖补丁里的键', () => {
    const base = {
      display_format: 'plain',
      display_decimals: -1,
      display_thousands: true,
      null_display: '-',
      display_align: 'right',
      display_valign: 'top',
      display_max_len: 0,
      display_prefix: '',
      display_suffix: '',
      display_wrap: false,
      display_unit: 'none',
      display_negative: 'minus',
      display_date_format: 'iso',
      display_boolean_style: 'yesno',
      display_boolean_true: '',
      display_boolean_false: '',
      display_as_text: false,
    } as const
    const next = mergeDisplayConfig(base, { format: 'percent', align: 'center' })
    expect(next.display_format).toBe('percent')
    expect(next.display_align).toBe('center')
    expect(next.null_display).toBe('-')
    expect(next.display_valign).toBe('top')
  })
})
