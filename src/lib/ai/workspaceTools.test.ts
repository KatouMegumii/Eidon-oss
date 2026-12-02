import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  createPageTool,
  deletePageTool,
  listPagesTool,
  listProjectsTool,
  openPageTool,
  renamePageTool,
  MAX_LISTED_PROJECTS,
  type CreatePageResult,
  type OpenPageResult,
  type PageListView,
  type ProjectListView,
} from './workspaceTools'
import type { TSchema } from 'typebox'
import type { EidonTool } from './tools'
import { registerNavigator, registerPathnameSource } from '../bridges'
import { resetNavigator } from '../bridges.testkit'
import { registerPageBridge } from '../bridges'
import { resetPageBridge } from '../bridges.testkit'

vi.mock('../pageApi', () => ({
  pageApi: { create: vi.fn(), list: vi.fn(), rename: vi.fn(), remove: vi.fn() },
}))
vi.mock('../pageLayoutApi', () => ({ pageLayoutApi: { get: vi.fn() } }))
vi.mock('../projectApi', () => ({ projectApi: { list: vi.fn() } }))

import { pageApi, type CanvasPage } from '../pageApi'
import { pageLayoutApi } from '../pageLayoutApi'
import { projectApi } from '../projectApi'
import { queryClient } from '../queryClient'
import { queryKeys } from '../queryKeys'

/** 路由上下文：这两个工具都靠"当前在哪个项目"。 */
vi.mock('./currentView', () => ({
  currentView: () => ({
    project: { id: 'p1', name: '销售项目' },
    page: null,
    dataset: null,
    focused: null,
  }),
}))

const run = async <T>(tool: EidonTool<TSchema, T>, args: unknown): Promise<T> => {
  const result = (await (
    tool.execute as unknown as (id: string, p: unknown) => Promise<{ details: T }>
  )('call_1', args)) as { details: T }
  return result.details
}

/** 模拟编辑器挂载（真实应用里是 React 渲染一帧之后）。 */
function mountEditor(pageId: string) {
  registerPageBridge({
    pageId,
    projectId: 'p1',
    getLayout: () => ({ page: {}, nodes: [] }) as never,
    getSelection: () => [],
    getAlignTarget: () => 'canvas',
    applyNodes: () => {},
    setPreview: () => {},
    locate: () => {},
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  resetNavigator()
  resetPageBridge()
})

describe('list_pages —— 只读，让 agent 先看清项目里有什么', () => {
  it('列出当前项目的页面', async () => {
    vi.mocked(pageApi.list).mockResolvedValue([
      { id: 'pg1', name: '总览', project_id: 'p1', created_at: '', updated_at: '2026-10-15' },
    ] as never)

    const view = await run<PageListView>(listPagesTool, {})
    expect(pageApi.list).toHaveBeenCalledWith('p1')
    expect(view.project_name).toBe('销售项目')
    expect(view.pages).toEqual([{ id: 'pg1', name: '总览', updated_at: '2026-10-15' }])
    expect(view.omitted).toBe(0)
  })

  it('页面太多时**如实说略过了多少**（不静默截断）', async () => {
    vi.mocked(pageApi.list).mockResolvedValue(
      Array.from({ length: 60 }, (_, i) => ({
        id: `pg${i}`,
        name: `页${i}`,
        updated_at: '',
      })) as never,
    )
    const view = await run<PageListView>(listPagesTool, {})
    expect(view.pages).toHaveLength(50)
    expect(view.page_count).toBe(60)
    expect(view.omitted).toBe(10)
  })

  it('只读：权限是 auto（不弹确认）', () => {
    expect(listPagesTool.permission).toBe('auto')
  })
})

describe('create_page —— 建完**真的把用户带过去**', () => {
  it('建页面 + 跳过去 + 报告编辑器就绪', async () => {
    vi.mocked(pageApi.create).mockResolvedValue({
      id: 'pg9',
      name: '月度看板',
      project_id: 'p1',
      created_at: '',
      updated_at: '',
    } as never)
    const navigate = vi.fn()
    registerNavigator(navigate)
    // 模拟编辑器挂载（真实应用里是 React 渲染一帧之后）
    setTimeout(() => {
      registerPageBridge({
        pageId: 'pg9',
        projectId: 'p1',
        getLayout: () => ({ page: {}, nodes: [] }) as never,
        getSelection: () => [],
        getAlignTarget: () => 'canvas',
        applyNodes: () => {},
        setPreview: () => {},
        locate: () => {},
      })
    }, 10)

    const result = await run<CreatePageResult>(createPageTool, { name: '月度看板' })

    expect(pageApi.create).toHaveBeenCalledWith('p1', '月度看板')
    expect(navigate).toHaveBeenCalledWith('/projects/p1/canvas/pg9')
    expect(result).toMatchObject({ page_id: 'pg9', navigated: true, editor_ready: true })
  })

  it('建完写回项目的页面列表：侧栏 / 概览立刻看得到（不靠换路由重拉）', async () => {
    const created = { id: 'pg9', name: '月度看板', project_id: 'p1' } as CanvasPage
    vi.mocked(pageApi.create).mockResolvedValue(created)
    const existing = { id: 'pg1', name: '经营看板', project_id: 'p1' } as CanvasPage
    queryClient.setQueryData(queryKeys.projectPages('p1'), [existing])

    await run<CreatePageResult>(createPageTool, { name: '月度看板' })

    expect(
      queryClient.getQueryData<CanvasPage[]>(queryKeys.projectPages('p1'))?.map((p) => p.id),
    ).toEqual(['pg1', 'pg9'])
    queryClient.clear()
  })

  it('**没有导航出口时如实说**（不假装已经带过去了）', async () => {
    vi.mocked(pageApi.create).mockResolvedValue({
      id: 'pg9',
      name: '看板',
      project_id: 'p1',
      created_at: '',
      updated_at: '',
    } as never)

    const result = await run<CreatePageResult>(createPageTool, {})
    expect(result.navigated).toBe(false)
    // 跳不了就不该等编辑器（它根本不会出现）
    expect(result.editor_ready).toBe(false)
  })

  it('会改东西：权限是 ask，并且**执行前给干跑摘要**', () => {
    expect(createPageTool.permission).toBe('ask')
    expect(createPageTool.preview?.({ name: '月度看板' })).toEqual({
      text: '新建页面「月度看板」并打开',
    })
    expect(createPageTool.preview?.({})).toEqual({ text: '新建页面并打开' })
  })

  it('拿的是**第二个**参数（pi 的签名是 `(toolCallId, params)`）', async () => {
    vi.mocked(pageApi.create).mockResolvedValue({
      id: 'pg9',
      name: '自动编号',
      project_id: 'p1',
      created_at: '',
      updated_at: '',
    } as never)
    await run<CreatePageResult>(createPageTool, { name: '真名字' })
    // 若把 toolCallId 当参数用，这里会变成 'call_1'
    expect(pageApi.create).toHaveBeenCalledWith('p1', '真名字')
  })

  it('在会话里新建 = **四栏**（不离开对话，用户 2026-11-16）', async () => {
    vi.mocked(pageApi.create).mockResolvedValue({
      id: 'pg9',
      name: '月度看板',
      project_id: 'p1',
      created_at: '',
      updated_at: '',
    } as never)
    const navigate = vi.fn()
    registerNavigator(navigate)
    registerPathnameSource(() => '/chat/s1')
    mountEditor('pg9')

    const result = await run<CreatePageResult>(createPageTool, { name: '月度看板' })

    expect(navigate).toHaveBeenCalledWith('/chat/s1/canvas/p1/pg9')
    expect(result).toMatchObject({ page_id: 'pg9', navigated: true, editor_ready: true })
  })

  it('新会话（`/chat` 没有 id）仍整屏进编辑器 —— 三栏地址拼不出来', async () => {
    vi.mocked(pageApi.create).mockResolvedValue({
      id: 'pg9',
      name: '月度看板',
      project_id: 'p1',
      created_at: '',
      updated_at: '',
    } as never)
    const navigate = vi.fn()
    registerNavigator(navigate)
    registerPathnameSource(() => '/chat')
    mountEditor('pg9')

    await run<CreatePageResult>(createPageTool, { name: '月度看板' })

    expect(navigate).toHaveBeenCalledWith('/projects/p1/canvas/pg9')
  })
})

describe('list_projects —— 不在项目里时先看有哪些', () => {
  it('列出项目，超上限如实说略过多少', async () => {
    vi.mocked(projectApi.list).mockResolvedValue(
      Array.from({ length: MAX_LISTED_PROJECTS + 2 }, (_, i) => ({
        id: `p${i}`,
        name: `项目 ${i}`,
        description: '',
        created_at: '',
        updated_at: '2026-11-01',
        last_opened_at: null,
      })) as never,
    )

    const view = await run<ProjectListView>(listProjectsTool, {})
    expect(view.total).toBe(MAX_LISTED_PROJECTS + 2)
    expect(view.projects).toHaveLength(MAX_LISTED_PROJECTS)
    expect(view.omitted).toBe(2)
  })
})

describe('open_page —— 把用户带过去，项目 id 从页面自己取', () => {
  it('读页面拿 project_id → 导航 → 编辑器就绪', async () => {
    vi.mocked(pageLayoutApi.get).mockResolvedValue({
      page: { id: 'pg1', name: '经营看板', project_id: 'p1', width: 1200, height: 800 },
      nodes: [],
    } as never)
    const navigate = vi.fn()
    registerNavigator(navigate)
    // 编辑器已经挂着：waitForEditor 立刻返回 true
    registerPageBridge({
      pageId: 'pg1',
      projectId: 'p1',
      getLayout: () => ({ page: {}, nodes: [] }) as never,
      getSelection: () => [],
      getAlignTarget: () => 'canvas',
      applyNodes: () => {},
      setPreview: () => {},
      locate: () => {},
    })

    const result = await run<OpenPageResult>(openPageTool, { page_id: 'pg1' })

    expect(pageLayoutApi.get).toHaveBeenCalledWith('pg1')
    expect(navigate).toHaveBeenCalledWith('/projects/p1/canvas/pg1')
    expect(result).toMatchObject({
      page_id: 'pg1',
      page_name: '经营看板',
      project_id: 'p1',
      navigated: true,
      editor_ready: true,
    })
  })

  it('没有导航出口时说没打开，不假装成功', async () => {
    vi.mocked(pageLayoutApi.get).mockResolvedValue({
      page: { id: 'pg2', name: '月报', project_id: 'p1', width: 800, height: 600 },
      nodes: [],
    } as never)
    const result = await run<OpenPageResult>(openPageTool, { page_id: 'pg2' })
    expect(result.navigated).toBe(false)
    expect(result.editor_ready).toBe(false)
  })

  it('在对话里打开 = **四栏**（不离开对话，用户 2026-11-16）', async () => {
    vi.mocked(pageLayoutApi.get).mockResolvedValue({
      page: { id: 'pg1', name: '经营看板', project_id: 'p1', width: 1200, height: 800 },
      nodes: [],
    } as never)
    const navigate = vi.fn()
    registerNavigator(navigate)
    registerPathnameSource(() => '/chat/s1')
    mountEditor('pg1')

    await run<OpenPageResult>(openPageTool, { page_id: 'pg1' })

    expect(navigate).toHaveBeenCalledWith('/chat/s1/canvas/p1/pg1')
  })

  it('已经在四栏里换一页：会话 id 留着，还是四栏', async () => {
    vi.mocked(pageLayoutApi.get).mockResolvedValue({
      page: { id: 'pg2', name: '月报', project_id: 'p1', width: 800, height: 600 },
      nodes: [],
    } as never)
    const navigate = vi.fn()
    registerNavigator(navigate)
    registerPathnameSource(() => '/chat/s1/canvas/p1/pg1')
    mountEditor('pg2')

    await run<OpenPageResult>(openPageTool, { page_id: 'pg2' })

    expect(navigate).toHaveBeenCalledWith('/chat/s1/canvas/p1/pg2')
  })
})

describe('页面维护 —— 改名 / 删除（2026-11-20）', () => {
  it('rename_page：任意页都能改，不必开着', async () => {
    vi.mocked(pageLayoutApi.get).mockResolvedValue({
      page: { id: 'pg1', name: '旧名字', project_id: 'p1', width: 1200, height: 800 },
      nodes: [],
    } as never)
    vi.mocked(pageApi.rename).mockResolvedValue({
      id: 'pg1',
      project_id: 'p1',
      name: '新名字',
      created_at: '',
      updated_at: '',
    } as never)

    const details = await run<{ page_id: string; old_name: string; name: string }>(renamePageTool, {
      page_id: 'pg1',
      name: '  新名字  ',
    })
    expect(pageApi.rename).toHaveBeenCalledWith('pg1', '新名字')
    expect(details).toMatchObject({ page_id: 'pg1', old_name: '旧名字', name: '新名字' })
  })

  it('rename_page：空名字拒绝，不调命令', async () => {
    await expect(run(renamePageTool, { page_id: 'pg1', name: '   ' })).rejects.toThrow(
      /页面名不能为空/,
    )
    expect(pageApi.rename).not.toHaveBeenCalled()
  })

  it('delete_page：进回收站；正开着的那一页会把用户带回对话', async () => {
    vi.mocked(pageLayoutApi.get).mockResolvedValue({
      page: { id: 'pg1', name: '经营看板', project_id: 'p1', width: 1200, height: 800 },
      nodes: [],
    } as never)
    vi.mocked(pageApi.remove).mockResolvedValue(undefined)
    const navigate = vi.fn()
    registerNavigator(navigate)
    registerPathnameSource(() => '/chat/s1/canvas/p1/pg1')
    mountEditor('pg1')

    const details = await run<{ was_open: boolean; name: string }>(deletePageTool, {
      page_id: 'pg1',
    })
    expect(pageApi.remove).toHaveBeenCalledWith('pg1')
    expect(details).toMatchObject({ was_open: true, name: '经营看板' })
    expect(navigate).toHaveBeenCalledWith('/chat/s1')
  })

  it('delete_page：其它页开着就不动地址', async () => {
    vi.mocked(pageLayoutApi.get).mockResolvedValue({
      page: { id: 'pg2', name: '别的页', project_id: 'p1', width: 1200, height: 800 },
      nodes: [],
    } as never)
    vi.mocked(pageApi.remove).mockResolvedValue(undefined)
    const navigate = vi.fn()
    registerNavigator(navigate)
    mountEditor('pg1')

    const details = await run<{ was_open: boolean }>(deletePageTool, { page_id: 'pg2' })
    expect(details.was_open).toBe(false)
    expect(navigate).not.toHaveBeenCalled()
  })
})
