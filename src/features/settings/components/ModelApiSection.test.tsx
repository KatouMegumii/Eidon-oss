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

  it('添加先选类型：两种协议 + 常见服务预设；选「本地 Ollama」只填好名称、地址与协议', async () => {
    const user = userEvent.setup()
    render(<ModelApiSection />)
    await user.click(await screen.findByRole('button', { name: '添加端点' }))
    const picker = await screen.findByRole('dialog', { name: '添加端点' })
    const cells = within(picker)
      .getAllByRole('button')
      .filter((b) => b.classList.contains('type-cell'))
      .map((b) => b.querySelector('.type-cell__label')?.textContent)
    expect(cells).toEqual([
      'OpenAI 兼容',
      'Anthropic',
      'OpenAI',
      'DeepSeek',
      'OpenRouter',
      '本地 Ollama',
    ])
    await user.click(within(picker).getByRole('button', { name: '本地 Ollama' }))

    const dialog = await screen.findByRole('dialog', { name: '添加 本地 Ollama' })
    expect(within(dialog).getByLabelText('名称')).toHaveValue('本地 Ollama')
    expect(within(dialog).getByLabelText('Base URL')).toHaveValue('http://localhost:11434/v1')
    expect(within(dialog).getByLabelText('API Key')).toHaveValue('')
    // 表单里不再换协议
    expect(within(dialog).queryByRole('button', { name: '协议' })).not.toBeInTheDocument()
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

  it('选协议 → 空白表单；「返回」回到类型格子', async () => {
    const user = userEvent.setup()
    render(<ModelApiSection />)
    await user.click(await screen.findByRole('button', { name: '添加端点' }))
    await user.click(await screen.findByRole('button', { name: 'Anthropic' }))
    const dialog = await screen.findByRole('dialog', { name: '添加 Anthropic 端点' })
    expect(within(dialog).getByLabelText('Base URL')).toHaveValue('')
    await user.click(within(dialog).getByRole('button', { name: '返回' }))
    expect(await screen.findByRole('dialog', { name: '添加端点' })).toBeInTheDocument()
  })

  it('类型格子：方向键在格子之间移动', async () => {
    const user = userEvent.setup()
    render(<ModelApiSection />)
    await user.click(await screen.findByRole('button', { name: '添加端点' }))
    const first = await screen.findByRole('button', { name: 'OpenAI 兼容' })
    await waitFor(() => expect(first).toHaveFocus())
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('button', { name: 'Anthropic' })).toHaveFocus()
    // 四列：往下一行 = 往后四格
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('button', { name: '本地 Ollama' })).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    expect(screen.getByRole('button', { name: 'OpenRouter' })).toHaveFocus()
    await user.keyboard('{Home}')
    expect(first).toHaveFocus()
    await user.keyboard('{End}')
    expect(screen.getByRole('button', { name: '本地 Ollama' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('dialog', { name: '添加 本地 Ollama' })).toBeInTheDocument()
  })

  it('后端拒绝（地址不合法）时把原因摆在表单里，不关弹窗', async () => {
    api.save.mockRejectedValue(new Error('端点地址必须以 http:// 或 https:// 开头'))
    const user = userEvent.setup()
    render(<ModelApiSection />)
    await user.click(await screen.findByRole('button', { name: '添加端点' }))
    await user.click(await screen.findByRole('button', { name: 'OpenAI 兼容' }))
    const dialog = await screen.findByRole('dialog', { name: '添加 OpenAI 兼容 端点' })
    await user.type(within(dialog).getByLabelText('名称'), 'x')
    await user.type(within(dialog).getByLabelText('Base URL'), 'localhost')
    await user.click(within(dialog).getByRole('button', { name: '保存' }))
    expect(await within(dialog).findByText(/必须以 http/)).toBeInTheDocument()
  })

  it('编辑：Key 只进不出（输入框是空的），可以显式清掉已存的', async () => {
    api.list.mockResolvedValue([{ ...OLLAMA, has_token: true }])
    const user = userEvent.setup()
    render(<ModelApiSection />)
    await user.click(await screen.findByRole('button', { name: '本地 Ollama 的更多操作' }))
    await user.click(await screen.findByRole('menuitem', { name: '编辑' }))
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
    const user = userEvent.setup()
    render(<ModelApiSection />)
    await user.click(await screen.findByRole('button', { name: 'Coding Plan 的更多操作' }))
    expect(await screen.findByRole('menuitem', { name: '删除' })).toBeDisabled()
  })

  it('端点行：手填端点不问额度；提供方端点右侧是剩余额度，展开有额度一行', async () => {
    api.list.mockResolvedValue([
      OLLAMA,
      { ...OLLAMA, id: 'default', label: '托管端点', provider: 'some_plugin' },
    ])
    api.quota.mockResolvedValue({ plan: 'b150', used: 25, remaining: 75, unit: 'USD' })
    const user = userEvent.setup()
    render(<ModelApiSection />)
    expect(await screen.findByText('剩 $75.00')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '托管端点' }))
    const detail = screen.getByRole('region', { name: '托管端点' })
    expect(within(detail).getByText('额度 · b150')).toBeInTheDocument()
    expect(within(detail).getByRole('meter', { name: '已用额度' })).toHaveAttribute(
      'aria-valuenow',
      '25',
    )
    expect(api.quota).toHaveBeenCalledTimes(1)
    expect(api.quota).toHaveBeenCalledWith('default')
  })

  it('端点行：说明是「协议 · 主机」、右侧是默认模型；展开是模型清单（默认排第一并标「默认」）与凭据', async () => {
    api.list.mockResolvedValue([OLLAMA])
    api.models.mockResolvedValue([
      { id: 'llama3', name: 'llama3' },
      { id: 'qwen3:8b', name: 'qwen3:8b' },
    ])
    const user = userEvent.setup()
    render(<ModelApiSection />)
    expect(await screen.findByText('OpenAI 兼容 · localhost:11434')).toBeInTheDocument()
    expect(screen.getByText('qwen3:8b')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '本地 Ollama' }))
    const detail = screen.getByRole('region', { name: '本地 Ollama' })
    await waitFor(() => expect(within(detail).getAllByTitle(/llama3|qwen3/)).toHaveLength(2))
    expect(
      within(detail)
        .getAllByTitle(/llama3|qwen3/)
        .map((n) => n.textContent),
    ).toEqual(['qwen3:8b', 'llama3'])
    expect(within(detail).getByText('默认')).toBeInTheDocument()
    expect(within(detail).getByText('未设置 API Key')).toBeInTheDocument()
  })
})
