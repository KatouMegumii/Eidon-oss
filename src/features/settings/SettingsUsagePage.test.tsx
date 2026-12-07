import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen } from '@testing-library/react'

const loadTokenPoints = vi.hoisted(() => vi.fn())
const listRuns = vi.hoisted(() => vi.fn())
const listEndpoints = vi.hoisted(() => vi.fn())
vi.mock('../../lib/tokenActivity', async () => ({
  ...(await vi.importActual<typeof import('../../lib/tokenActivity')>('../../lib/tokenActivity')),
  loadTokenPoints,
}))
vi.mock('../../lib/agentSessionApi', async () => {
  const actual = await vi.importActual<typeof import('../../lib/agentSessionApi')>(
    '../../lib/agentSessionApi',
  )
  return { ...actual, agentRunApi: { ...actual.agentRunApi, list: listRuns } }
})
vi.mock('../../lib/aiEndpointApi', async () => {
  const actual =
    await vi.importActual<typeof import('../../lib/aiEndpointApi')>('../../lib/aiEndpointApi')
  return { ...actual, aiEndpointApi: { ...actual.aiEndpointApi, list: listEndpoints } }
})

import { renderWithQuery } from '../../test/renderWithQuery.testkit'
import SettingsUsagePage from './SettingsUsagePage'

beforeEach(() => {
  loadTokenPoints.mockReset()
  listRuns.mockReset()
  listEndpoints.mockReset()
  listRuns.mockResolvedValue([])
  listEndpoints.mockResolvedValue([])
})

describe('SettingsUsagePage · 用量', () => {
  it('空用量：五格读数、空模型与覆盖三格都在', async () => {
    loadTokenPoints.mockResolvedValue([])
    renderWithQuery(<SettingsUsagePage />)

    expect(await screen.findByText('Token 活动')).toBeInTheDocument()
    for (const label of ['累计 Token', '峰值 Token', '最长聊天', '当前连续', '最长连续']) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
    for (const tab of ['每日', '每周', '累计']) {
      expect(screen.getByRole('tab', { name: tab })).toBeInTheDocument()
    }
    expect(screen.getByText('模型明细')).toBeInTheDocument()
    expect(screen.getByText('还没有用量')).toBeInTheDocument()
    for (const label of ['未返回 Token', '价格未知', '兜底模型']) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
  })

  it('有数据：模型行带缓存命中与费用', async () => {
    loadTokenPoints.mockResolvedValue([
      {
        at: Math.round(new Date(2026, 11, 7, 10).getTime() / 1000),
        tokens: 100,
        input: 50,
        output: 0,
        cache_read: 50,
        cache_write: 0,
        model: 'm1',
        cost: 1,
        session_id: 's1',
      },
    ])
    listRuns.mockResolvedValue([
      { model: 'm1', started_at: Math.round(Date.now() / 1000), endpoint_id: 'ep1' },
    ])
    listEndpoints.mockResolvedValue([{ id: 'ep1', label: '本地 Ollama' }])

    renderWithQuery(<SettingsUsagePage />)

    expect(await screen.findByText('m1')).toBeInTheDocument()
    expect(screen.getByText('本地 Ollama')).toBeInTheDocument()
    expect(screen.getByText('1 次')).toBeInTheDocument()
    expect(screen.getByText('50%')).toBeInTheDocument()
    expect(screen.getByText('$1.00')).toBeInTheDocument()
    expect(screen.getAllByText('100').length).toBeGreaterThan(0)
  })
})
