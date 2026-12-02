import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * API 边界的契约测试（2026-10-22，审计 G5）。
 *
 * 为什么需要：13 个 `*Api.ts` 是**前端唯一说 IPC 语言的地方** —— 命令名、参数键名
 * （camelCase → snake_case）、可空默认值全在这里手写。写错不会在编译期报，
 * 只会在运行时变成一个 `NOT_FOUND` / 反序列化失败，而且往往只有点进那个功能才发现。
 *
 * 这里不测业务、不测后端，只钉**发出去的形状**：命令名 + 参数对象。
 * 每个模块挑"最容易漂移"的几条（嵌套 args、默认值、数组下标对齐），不是全覆盖。
 *
 * `pageApi` / `pageLayoutApi` 已有独立的契约测试（后者还钉了节点载荷映射），不在此重复。
 */
vi.mock('./invoke', () => ({ invoke: vi.fn() }))

import { invoke } from './invoke'
import { agentRunApi, agentSessionApi } from './agentSessionApi'
import { aiEndpointApi } from './aiEndpointApi'
import { datasetApi } from './datasetApi'
import { fileIngestApi } from './fileIngestApi'
import { importJobApi } from './importJobApi'
import { modelApi } from './modelApi'
import { projectApi } from './projectApi'
import { sqlApi } from './sqlApi'

const mock = vi.mocked(invoke)
const sent = (command: string, args?: Record<string, unknown>) =>
  expect(mock).toHaveBeenCalledWith(command, args)

beforeEach(() => {
  mock.mockReset()
  mock.mockResolvedValue(undefined as never)
})

describe('datasetApi', () => {
  it('create 的工程/名称/来源包在 args 里（嵌套一层，不是平铺）', () => {
    void datasetApi.create('p1', '订单', 'file')
    sent('create_dataset', { args: { project_id: 'p1', name: '订单', source_kind: 'file' } })
  })

  it('list 的 project_id 是下划线键', () => {
    void datasetApi.list('p1')
    sent('list_datasets', { project_id: 'p1' })
  })

  it('listAll 把 includeArchived 映射成 include_archived', () => {
    void datasetApi.listAll(true)
    sent('list_all_datasets', { include_archived: true })
  })

  it('rename / delete 用 dataset_id', () => {
    void datasetApi.rename('d1', '新名字')
    sent('rename_dataset', { dataset_id: 'd1', name: '新名字' })
    void datasetApi.remove('d1')
    sent('delete_dataset', { dataset_id: 'd1' })
  })
})

describe('importJobApi', () => {
  it('start 的三元组包在 args 里', () => {
    void importJobApi.start('d1', 'v1', 'file')
    sent('start_import_job', { args: { dataset_id: 'd1', version_id: 'v1', source_kind: 'file' } })
  })

  it('listAll 默认 limit = 50（任务中心的默认页大小）', () => {
    void importJobApi.listAll()
    sent('list_all_import_jobs', { limit: 50 })
  })

  it('cancel / get 都用 id', () => {
    void importJobApi.cancel('j1')
    sent('cancel_import_job', { id: 'j1' })
    void importJobApi.get('j1')
    sent('get_import_job', { id: 'j1' })
  })
})

describe('fileIngestApi', () => {
  it('previewFile 把缺省 config 显式传 null（后端要区分"没配"与"空配置"）', () => {
    void fileIngestApi.previewFile('/tmp/a.csv')
    sent('preview_import_file', { file_path: '/tmp/a.csv', config: null })
  })

  it('previewPaste 同样把 delimiter / config 缺省成 null', () => {
    void fileIngestApi.previewPaste('a,b')
    sent('preview_paste_text', { text: 'a,b', delimiter: null, config: null })
  })

  it('previewFields 把 null 单元格转成空串（与导入时的文本一致）', () => {
    void fileIngestApi.previewFields(['a'], [[null, 'x']])
    sent('preview_fields', { columns: ['a'], rows: [['', 'x']] })
  })
})

describe('sqlApi', () => {
  it('run 的 limit / aliases 缺省为 null（不是 undefined、不是空数组）', () => {
    void sqlApi.run(['v1', 'v2'], 'select 1')
    sent('run_sql_analysis', {
      source_version_ids: ['v1', 'v2'],
      sql: 'select 1',
      limit: null,
      source_aliases: null,
    })
  })

  it('给了别名就原样带过去（下标必须与版本 id 对齐）', () => {
    void sqlApi.run(['v1'], 'select * from a', 10, ['a'])
    sent('run_sql_analysis', {
      source_version_ids: ['v1'],
      sql: 'select * from a',
      limit: 10,
      source_aliases: ['a'],
    })
  })
})

describe('modelApi', () => {
  it('复合数据集把 input 包在 args 里', () => {
    const input = { name: '复合' } as never
    void modelApi.createComposite(input)
    sent('create_composite_dataset', { args: input })
  })

  it('run / delete 用 model_id', () => {
    void modelApi.run('m1')
    sent('run_model', { model_id: 'm1' })
    void modelApi.remove('m1')
    sent('delete_model', { model_id: 'm1' })
  })
})

describe('projectApi', () => {
  it('create 把 name / description 包进 args', () => {
    void projectApi.create('新项目', '说明')
    sent('create_project', { args: { name: '新项目', description: '说明' } })
  })

  it('open / delete 用 id', () => {
    void projectApi.open('p1')
    sent('open_project', { id: 'p1' })
    void projectApi.delete('p1')
    sent('delete_project', { id: 'p1' })
  })
})

describe('agentSessionApi / agentRunApi', () => {
  it('会话列表的 project_id 缺省为 null（全局列表）', () => {
    void agentSessionApi.list()
    sent('agent_sessions_list', { project_id: null })
  })

  it('改名 / 删除用 session_id', () => {
    void agentSessionApi.rename('s1', '新标题')
    sent('agent_session_rename', { session_id: 's1', title: '新标题' })
    void agentSessionApi.remove('s1')
    sent('agent_session_delete', { session_id: 's1' })
  })

  it('跑一轮用 request 包一层', () => {
    const request = { session_id: 's1' } as never
    void agentRunApi.record(request)
    sent('agent_run_record', { request })
  })
})

describe('aiEndpointApi', () => {
  it('save 把 request 包一层', () => {
    const request = { name: 'x' } as never
    void aiEndpointApi.save(request)
    sent('ai_endpoint_save', { request })
  })

  it('remove 用 id', () => {
    void aiEndpointApi.remove('e1')
    sent('ai_endpoint_delete', { id: 'e1' })
  })
})
