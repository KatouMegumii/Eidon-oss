import { describe, expect, it, vi } from 'vitest'
import { createContext, useContext, type ReactNode } from 'react'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

/**
 * 设置首页三块：账户 / 模型 / 数据（用量 2026-12-07 拆到 /settings/usage）。S1 起连接、端点、关联账号都是身份行：
 * 账户 = 一张卡（本机资料 + 已关联账号各一行）；插件的连接行与内核的连接在「数据」同一个列表里；
 * 托管端点的插件往它那一行里补（状态 / 动作 / 详情）。页面不认识来源名，插件行共用的状态由插件
 * 自己的 Provider 建（OS-05）。这里只注册探针（不注册内部连接器），验证页面本身不依赖任何具体来源。
 */

vi.mock('../../lib/localProfileApi', () => ({
  localProfileApi: {
    get: vi.fn().mockResolvedValue({ name: 'yi', is_default: true }),
    set: vi
      .fn()
      .mockImplementation((name: string) =>
        Promise.resolve({ name: name.trim() || 'yi', is_default: !name.trim() }),
      ),
  },
}))
vi.mock('../../lib/aiEndpointApi', async () => {
  const actual =
    await vi.importActual<typeof import('../../lib/aiEndpointApi')>('../../lib/aiEndpointApi')
  return {
    ...actual,
    aiEndpointApi: {
      list: vi.fn().mockResolvedValue([]),
      models: vi.fn().mockResolvedValue([]),
      quota: vi.fn().mockResolvedValue(null),
    },
  }
})
vi.mock('../../lib/dataConnectionApi', async () => {
  const actual = await vi.importActual<typeof import('../../lib/dataConnectionApi')>(
    '../../lib/dataConnectionApi',
  )
  return {
    ...actual,
    dataConnectionApi: {
      list: vi.fn().mockResolvedValue([]),
      onSessionChanged: vi.fn().mockResolvedValue(() => {}),
    },
  }
})
vi.mock('../../lib/secretStorageApi', () => ({
  secretStorageApi: { status: vi.fn().mockResolvedValue('system') },
}))
vi.mock('../../lib/tokenActivity', async () => ({
  ...(await vi.importActual<typeof import('../../lib/tokenActivity')>('../../lib/tokenActivity')),
  loadTokenPoints: vi.fn().mockResolvedValue([]),
}))
vi.mock('../../lib/workspaceApi', () => ({
  workspaceApi: {
    current: vi.fn().mockResolvedValue({ name: '我的工作区', root: '/tmp/ws' }),
  },
}))

import {
  registerAccountLink,
  registerConnectionRow,
  registerConnectionType,
  registerEndpointExtension,
  registerSettingsProvider,
  type EndpointExtensionView,
  type IdentityRowView,
} from '../../lib/connectorRegistry'
import { aiEndpointApi, type AiEndpoint } from '../../lib/aiEndpointApi'
import { localProfileApi } from '../../lib/localProfileApi'
import { renderWithQuery as render } from '../../test/renderWithQuery.testkit'
import SettingsStatsPage from './SettingsStatsPage'

/** 探针插件的共享状态：Provider 建一份，行从 context 读。 */
const ProbeCtx = createContext<{ token: object } | null>(null)
const seen: unknown[] = []
function ProbeProvider({ children }: { children: ReactNode }) {
  return <ProbeCtx.Provider value={{ token: {} }}>{children}</ProbeCtx.Provider>
}
function probeRow(view: Omit<IdentityRowView, 'icon'>) {
  return function ProbeRow({ children }: { children: (v: IdentityRowView) => ReactNode }) {
    seen.push(useContext(ProbeCtx)?.token)
    return children({ icon: null, ...view })
  }
}
function ProbeExtend({ children }: { children: (ext: EndpointExtensionView) => ReactNode }) {
  seen.push(useContext(ProbeCtx)?.token)
  return children({
    status: { label: '已连接', tone: 'ok' },
    actions: [{ id: 'probe_cred', label: '更新探针凭据', onSelect: () => {} }],
    detail: <span>探针凭据</span>,
  })
}

const ENDPOINT: AiEndpoint = {
  id: 'probe_ep',
  label: '托管探针',
  base_url: 'https://probe.example.com/v1',
  protocol: 'openai',
  default_model: 'probe-model',
  secret_account: '',
  created_at: 1,
  last_used_at: null,
  has_token: true,
  provider: 'probe_provider',
}

function section(name: string) {
  return screen.getByRole('heading', { name }).closest('section') as HTMLElement
}

describe('SettingsStatsPage · 三块 + 注册', () => {
  it('没装插件：账户只有本机资料，模型与数据是空表（整行即添加）；用量已拆到独立页', async () => {
    render(<SettingsStatsPage />)
    expect(await within(section('账户')).findByText('yi')).toBeInTheDocument()
    expect(within(section('账户')).queryByTestId('probe-card')).not.toBeInTheDocument()
    expect(
      await within(section('模型')).findByRole('button', { name: '添加端点' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '用量' })).toBeNull()
    expect(
      await within(section('数据')).findByRole('button', { name: '添加连接' }),
    ).toBeInTheDocument()
  })

  it('本机资料可以改名，回车落库', async () => {
    render(<SettingsStatsPage />)
    await within(section('账户')).findByText('yi')
    await userEvent.click(screen.getByRole('button', { name: '改名' }))
    const input = screen.getByRole('textbox', { name: '名字' })
    await userEvent.clear(input)
    await userEvent.type(input, '小林{Enter}')
    await waitFor(() => expect(localProfileApi.set).toHaveBeenCalledWith('小林'))
    expect(await within(section('账户')).findByText('小林')).toBeInTheDocument()
  })

  it('插件行：关联账号在本机资料同一张卡里（挂「填充资料」），连接行进「数据」列表，端点扩展补进它那一行', async () => {
    registerSettingsProvider({ id: 'probe', Provider: ProbeProvider })
    registerAccountLink({
      id: 'probe_link',
      label: '示例',
      Row: probeRow({
        name: '示例账号',
        status: { label: '已登录', tone: 'ok' },
        primary: { id: 'relogin', label: '重新登录', onSelect: () => {} },
      }),
      useStatus: () => ({ linked: true, profile: { name: '示例名' } }),
    })
    registerConnectionRow({
      id: 'probe_conn',
      Row: probeRow({
        name: '探针连接',
        description: '探针 · 2 个工具',
        status: { label: '需授权', tone: 'warn' },
        detail: <span>探针详情</span>,
      }),
    })
    registerEndpointExtension({ provider: 'probe_provider', Extend: ProbeExtend })
    vi.mocked(aiEndpointApi.list).mockResolvedValueOnce([ENDPOINT])
    render(<SettingsStatsPage />)

    // 账户：一张卡里两行，本机资料在前
    const accounts = within(section('账户')).getByRole('list', { name: '账户' })
    expect(within(accounts).getAllByRole('listitem')).toHaveLength(2)
    expect(await within(accounts).findByText('yi')).toBeInTheDocument()
    expect(within(accounts).getByText('示例账号')).toBeInTheDocument()
    // 「填充资料」挂在关联账号那一行上，插件自己的主要动作挪进 ⋯
    await userEvent.click(within(accounts).getByRole('button', { name: '示例账号 的更多操作' }))
    expect(screen.getByRole('menuitem', { name: '重新登录' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(within(accounts).getByRole('button', { name: '填充资料' }))
    await waitFor(() => expect(localProfileApi.set).toHaveBeenCalledWith('示例名'))
    // 名字一样了就不再提供填充：插件自己的主要动作回到行上
    expect(await within(accounts).findByRole('button', { name: '重新登录' })).toBeInTheDocument()

    // 数据：没有内核连接时，插件行也照样在列表里；点行原地展开
    const data = within(section('数据')).getByRole('list', { name: '数据连接' })
    expect(within(data).getByText('需授权')).toBeInTheDocument()
    const toggle = within(data).getByRole('button', { name: '探针连接' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(within(data).getByRole('region', { name: '探针连接' })).toHaveTextContent('探针详情')

    // 模型：托管端点一行，状态与凭据来自插件扩展
    const models = within(section('模型'))
    expect(await models.findByText('托管探针')).toBeInTheDocument()
    expect(models.getByText('OpenAI 兼容 · probe.example.com')).toBeInTheDocument()
    expect(models.getByText('已连接')).toBeInTheDocument()
    await userEvent.click(models.getByRole('button', { name: '托管探针' }))
    expect(models.getByRole('region', { name: '托管探针' })).toHaveTextContent('探针凭据')

    expect(seen.length).toBeGreaterThanOrEqual(3)
    expect(new Set(seen.slice(-3)).size).toBe(1)
    expect(seen[seen.length - 1]).toBeDefined()
  })

  it('一次只展开一行：展开另一行时前一行收起；Enter 与空格都能切换', async () => {
    registerConnectionRow({
      id: 'probe_a',
      Row: probeRow({ name: '甲连接', detail: <span>甲详情</span> }),
    })
    registerConnectionRow({
      id: 'probe_b',
      Row: probeRow({ name: '乙连接', detail: <span>乙详情</span> }),
    })
    render(<SettingsStatsPage />)
    const data = within(section('数据'))
    const a = await data.findByRole('button', { name: '甲连接' })
    const b = data.getByRole('button', { name: '乙连接' })

    a.focus()
    await userEvent.keyboard('{Enter}')
    expect(a).toHaveAttribute('aria-expanded', 'true')
    b.focus()
    await userEvent.keyboard(' ')
    expect(b).toHaveAttribute('aria-expanded', 'true')
    expect(a).toHaveAttribute('aria-expanded', 'false')
    expect(data.queryByText('甲详情')).not.toBeInTheDocument()
    await userEvent.keyboard(' ')
    expect(b).toHaveAttribute('aria-expanded', 'false')
  })

  it('新增的类型格子：插件类型与内核类型并排；已连上的单例标「已连接」，选它就定位到已有的那一行', async () => {
    const onAdd = vi.fn()
    const onAddFresh = vi.fn()
    registerConnectionRow({
      id: 'probe_single',
      Row: probeRow({ name: '单例连接', detail: <span>单例详情</span> }),
    })
    registerConnectionType({
      id: 'probe_single',
      label: '单例插件',
      icon: null,
      onAdd,
      useConnected: () => true,
    })
    registerConnectionType({
      id: 'probe_fresh',
      label: '新插件',
      icon: null,
      onAdd: onAddFresh,
      useConnected: () => false,
    })
    const user = userEvent.setup()
    render(<SettingsStatsPage />)
    const data = within(section('数据'))
    await user.click(await data.findByRole('button', { name: '添加连接' }))
    let picker = await screen.findByRole('dialog', { name: '添加连接' })
    expect(within(picker).getByRole('button', { name: 'PostgreSQL' })).toBeInTheDocument()
    const single = within(picker).getByRole('button', { name: '单例插件' })
    expect(single).toHaveAccessibleDescription('已连接')

    await user.click(single)
    expect(onAdd).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: '添加连接' })).not.toBeInTheDocument()
    expect(data.getByRole('button', { name: '单例连接' })).toHaveAttribute('aria-expanded', 'true')

    // 没连上的插件类型：开始插件自己的流程，格子关掉
    await user.click(data.getByRole('button', { name: '添加连接' }))
    picker = await screen.findByRole('dialog', { name: '添加连接' })
    await user.click(within(picker).getByRole('button', { name: '新插件' }))
    expect(onAddFresh).toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: '添加连接' })).not.toBeInTheDocument()
  })

  it('托管端点的插件没装：那一行状态是「未装插件」', async () => {
    vi.mocked(aiEndpointApi.list).mockResolvedValueOnce([
      { ...ENDPOINT, id: 'orphan', label: '孤儿端点', provider: 'probe_not_installed' },
    ])
    render(<SettingsStatsPage />)
    expect(await within(section('模型')).findByText('孤儿端点')).toBeInTheDocument()
    expect(within(section('模型')).getByText('未装插件')).toBeInTheDocument()
  })
})
