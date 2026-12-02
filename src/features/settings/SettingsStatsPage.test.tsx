import { describe, expect, it, vi } from 'vitest'
import { createContext, useContext, type ReactNode } from 'react'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

/**
 * 设置首页四块：账户 / 模型 / 数据 / 用量（OS-04b 起「数据」有内核自己的连接表）。
 * 账户 = 本机资料（内核）+ 已关联账号（插件）；模型 / 数据的卡来自连接器注册表（OS-01）：
 * 页面按块、按注册顺序画卡，不认识来源名。插件卡共用的状态由插件自己的 Provider 建（OS-05）。
 * 这里只注册探针（不注册内部连接器），验证页面本身不依赖任何具体来源。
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
    aiEndpointApi: { list: vi.fn().mockResolvedValue([]), models: vi.fn().mockResolvedValue([]) },
  }
})
vi.mock('../../lib/dataConnectionApi', async () => {
  const actual = await vi.importActual<typeof import('../../lib/dataConnectionApi')>(
    '../../lib/dataConnectionApi',
  )
  return { ...actual, dataConnectionApi: { list: vi.fn().mockResolvedValue([]) } }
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
  registerCredentialCard,
  registerSettingsProvider,
} from '../../lib/connectorRegistry'
import { localProfileApi } from '../../lib/localProfileApi'
import { renderWithQuery as render } from '../../test/renderWithQuery.testkit'
import SettingsStatsPage from './SettingsStatsPage'

/** 探针插件的共享状态：Provider 建一份，卡从 context 读。 */
const ProbeCtx = createContext<{ token: object } | null>(null)
const seen: unknown[] = []
function ProbeProvider({ children }: { children: ReactNode }) {
  return <ProbeCtx.Provider value={{ token: {} }}>{children}</ProbeCtx.Provider>
}
function probeCard(label: string) {
  return function ProbeCard() {
    const ctx = useContext(ProbeCtx)
    seen.push(ctx?.token)
    return <section data-testid="probe-card">{label}</section>
  }
}

function section(name: string) {
  return screen.getByRole('heading', { name }).closest('section') as HTMLElement
}

describe('SettingsStatsPage · 四块 + 注册', () => {
  it('没装插件：账户只有本机资料，模型与数据是空表（整行即添加），用量单独一块', async () => {
    render(<SettingsStatsPage />)
    expect(await within(section('账户')).findByText('yi')).toBeInTheDocument()
    expect(within(section('账户')).queryByTestId('probe-card')).not.toBeInTheDocument()
    expect(
      await within(section('模型')).findByRole('button', { name: '添加端点' }),
    ).toBeInTheDocument()
    expect(within(section('用量')).getByRole('tab', { name: '每日' })).toBeInTheDocument()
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

  it('卡按块、按注册顺序画；已关联账号在本机资料下面，可一键填充名字；卡共用插件 Provider 的状态', async () => {
    registerSettingsProvider({ id: 'probe', Provider: ProbeProvider })
    registerAccountLink({
      id: 'probe_link',
      label: '示例',
      Card: probeCard('账'),
      useStatus: () => ({ linked: true, profile: { name: '示例名' } }),
    })
    registerCredentialCard({ id: 'probe_first', Card: probeCard('一') })
    registerCredentialCard({ id: 'probe_second', section: 'data', Card: probeCard('二') })
    registerCredentialCard({ id: 'probe_model', section: 'model', Card: probeCard('模') })
    render(<SettingsStatsPage />)

    // 缺省块是「数据」
    expect(
      within(section('数据'))
        .getAllByTestId('probe-card')
        .map((el) => el.textContent),
    ).toEqual(['一', '二'])
    expect(within(section('模型')).getByTestId('probe-card').textContent).toBe('模')
    // 账户：本机资料仍在，关联账号的卡跟在下面
    expect(within(section('账户')).getByTestId('probe-card').textContent).toBe('账')
    expect(await within(section('账户')).findByText('yi')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '用示例资料填充' }))
    await waitFor(() => expect(localProfileApi.set).toHaveBeenCalledWith('示例名'))

    expect(seen.length).toBeGreaterThanOrEqual(4)
    expect(new Set(seen.slice(-4)).size).toBe(1)
    expect(seen[seen.length - 1]).toBeDefined()
  })
})
