import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

/**
 * 设置 → 模型 API（OS-04）：端点列表的增 / 改 / 测 / 删。
 * 公开版只靠这一块让助手跑起来，所以"空表怎么引导、Key 怎么只进不出、测试怎么如实报"都要钉住。
 */

const api = vi.hoisted(() => ({
  list: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  models: vi.fn(),
  test: vi.fn(),
  quota: vi.fn(),
}))
vi.mock('../../../lib/aiEndpointApi', async () => {
  const actual = await vi.importActual<typeof import('../../../lib/aiEndpointApi')>(
    '../../../lib/aiEndpointApi',
  )
  return { ...actual, aiEndpointApi: api }
})
vi.mock('../../../lib/tokenActivity', async () => ({
  ...(await vi.importActual<typeof import('../../../lib/tokenActivity')>(
    '../../../lib/tokenActivity',
  )),
  loadTokenPoints: vi.fn().mockResolvedValue([]),
}))
const notify = vi.hoisted(() => vi.fn())
vi.mock('../../../components/notifications/useToast', () => ({ useToast: () => ({ notify }) }))
const loadEndpoints = vi.hoisted(() => vi.fn())
vi.mock('../../../store/agentStore', () => ({
  useAgentStore: (pick: (s: { loadEndpoints: () => void }) => unknown) => pick({ loadEndpoints }),
}))

import { renderWithQuery as render } from '../../../test/renderWithQuery.testkit'
import type { AiEndpoint } from '../../../lib/aiEndpointApi'
import { ModelApiSection } from './ModelApiSection'

const OLLAMA: AiEndpoint = {
  id: 'ep-1',
  label: '本地 Ollama',
  base_url: 'http://localhost:11434/v1',
  protocol: 'openai',
  default_model: 'qwen3:8b',
  secret_account: 'ai:endpoint:ep-1',
  created_at: 1,
  last_used_at: null,
  has_token: false,
}

beforeEach(() => {
  vi.clearAllMocks()
  api.list.mockResolvedValue([])
  api.models.mockResolvedValue([])
  api.save.mockImplementation(async (r) => ({ ...OLLAMA, ...r }))
  api.quota.mockResolvedValue(null)
})

describe('模型 API · 端点列表', () => {
  it('空表时整行就是「添加端点」（不另写引导句，标题旁也不重复一个 +）', async () => {
    render(<ModelApiSection />)
    expect(await screen.findAllByRole('button', { name: '添加端点' })).toHaveLength(1)
  })

  it('添加：协议默认 OpenAI 兼容，Key 留空就不发（本地服务不要 key），存完刷新助手的端点表', async () => {
    const user = userEvent.setup()
    render(<ModelApiSection />)
    await user.click(await screen.findByRole('button', { name: '添加端点' }))
    const dialog = await screen.findByRole('dialog', { name: '添加端点' })
    await user.type(within(dialog).getByLabelText('名称'), '本地 Ollama')
    await user.type(within(dialog).getByLabelText('Base URL'), 'http://localhost:11434/v1')
    await user.type(within(dialog).getByLabelText('默认模型'), 'qwen3:8b')
    await user.click(within(dialog).getByRole('button', { name: '保存' }))

    await waitFor(() => expect(api.save).toHaveBeenCalled())
    const req = api.save.mock.calls[0][0]
    expect(req).toMatchObject({
      label: '本地 Ollama',
      base_url: 'http://localhost:11434/v1',
      protocol: 'openai',
      default_model: 'qwen3:8b',
      token: null,
    })
    expect(req.id).toMatch(/^ep-[a-z0-9]+$/)
    await waitFor(() => expect(loadEndpoints).toHaveBeenCalled())
  })

  it('后端拒绝（地址不合法）时把原因摆在表单里，不关弹窗', async () => {
    api.save.mockRejectedValue(new Error('端点地址必须以 http:// 或 https:// 开头'))
    const user = userEvent.setup()
    render(<ModelApiSection />)
    await user.click(await screen.findByRole('button', { name: '添加端点' }))
    const dialog = await screen.findByRole('dialog', { name: '添加端点' })
    await user.type(within(dialog).getByLabelText('名称'), 'x')
    await user.type(within(dialog).getByLabelText('Base URL'), 'localhost')
    await user.click(within(dialog).getByRole('button', { name: '保存' }))
    expect(await within(dialog).findByText(/必须以 http/)).toBeInTheDocument()
  })

  it('编辑：Key 只进不出（输入框是空的），可以显式清掉已存的', async () => {
    api.list.mockResolvedValue([{ ...OLLAMA, has_token: true }])
    const user = userEvent.setup()
    render(<ModelApiSection />)
    await user.click(await screen.findByRole('button', { name: '编辑' }))
    const dialog = await screen.findByRole('dialog', { name: '编辑端点' })
    const key = within(dialog).getByLabelText('API Key') as HTMLInputElement
    expect(key.value).toBe('')
    await user.click(within(dialog).getByRole('button', { name: '清除已存的 Key' }))
    await user.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(api.save).toHaveBeenCalled())
    expect(api.save.mock.calls[0][0]).toMatchObject({ id: 'ep-1', token: '' })
  })

  it('拉不到模型列表时用默认模型测试；模型不调工具就如实按失败报', async () => {
    api.list.mockResolvedValue([OLLAMA])
    api.models.mockRejectedValue(new Error('404'))
    api.test.mockResolvedValue({
      model: 'qwen3:8b',
      tool_call: false,
      message: '连接正常，但模型没有调用工具',
    })
    const user = userEvent.setup()
    render(<ModelApiSection />)
    // 有默认模型：读不到列表也能测（列表退回成那一个）
    await waitFor(() => expect(screen.getByRole('button', { name: '测试' })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: '测试' }))
    await waitFor(() => expect(api.test).toHaveBeenCalledWith('ep-1', 'qwen3:8b'))
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        'error',
        '本地 Ollama · qwen3:8b',
        '连接正常，但模型没有调用工具',
      ),
    )
  })

  it('托管端点（插件种的 default）不能删', async () => {
    api.list.mockResolvedValue([
      { ...OLLAMA, id: 'default', label: 'Coding Plan', protocol: 'anthropic' },
    ])
    render(<ModelApiSection />)
    expect(await screen.findByRole('button', { name: '删除' })).toBeDisabled()
  })

  it('端点卡：手填端点不问额度；提供方端点有额度一行', async () => {
    api.list.mockResolvedValue([
      OLLAMA,
      { ...OLLAMA, id: 'default', label: '托管端点', provider: 'some_plugin' },
    ])
    api.quota.mockResolvedValue({ plan: 'b150', used: 25, remaining: 75, unit: 'USD' })
    render(<ModelApiSection />)
    expect(await screen.findByText('额度 · b150')).toBeInTheDocument()
    expect(screen.getByText('$75.00')).toBeInTheDocument()
    expect(api.quota).toHaveBeenCalledTimes(1)
    expect(api.quota).toHaveBeenCalledWith('default')
  })

  it('端点卡：模型数量，点开清单，默认模型排第一并标「默认」', async () => {
    api.list.mockResolvedValue([OLLAMA])
    api.models.mockResolvedValue([
      { id: 'llama3', name: 'llama3' },
      { id: 'qwen3:8b', name: 'qwen3:8b' },
    ])
    const user = userEvent.setup()
    render(<ModelApiSection />)
    await user.click(await screen.findByRole('button', { name: '2 个' }))
    const names = [...document.querySelectorAll('.model-line__name')].map((n) => n.textContent)
    expect(names).toEqual(['qwen3:8b', 'llama3'])
    expect(screen.getByText('默认')).toBeInTheDocument()
  })
})
