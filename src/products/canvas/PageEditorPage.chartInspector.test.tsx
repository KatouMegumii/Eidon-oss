import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { renderWithQuery as render } from '../../test/renderWithQuery.testkit'
import { addComponent } from './pageEditorActions.testkit'
import { ThemeProvider } from '../../context/ThemeContext'
import { PageActionsProvider, PageActionsSlot } from '../../components/layout/PageActions'
import { PageContextProvider } from '../../components/layout/PageContext'
import { ArtifactsSlot } from './artifactsSlot.testkit'
import type { CanvasPage, PageLayout, PageNode } from '../../lib/pageLayoutApi'

/**
 * 图表组件的右栏（用户 2026-11-19）：
 * 「画法」改名**图表类型**并挪进**样式**页签；「取数」改名 **Top N**；
 * 数据页签只留三块（数据源 / 通道 / Top N），两句说明文案不再出现。
 *
 * 单独一个文件是因为 `PageEditorPage.inspector.test.tsx` 已经贴着测试文件 1000 行的上限
 * （`testFileSize.test.ts`）—— 按行为拆，而不是继续往里堆。
 */
vi.mock('../../lib/pageApi', () => ({
  pageApi: { create: vi.fn(), list: vi.fn(), rename: vi.fn(), remove: vi.fn() },
}))

vi.mock('../../lib/pageLayoutApi', async (importOriginal) => ({
  // 建 `analysis` 节点要读默认图表样式（`lib/pageEditor/nodes.ts`）
  ...(await importOriginal<typeof import('../../lib/pageLayoutApi')>()),
  pageLayoutApi: {
    get: vi.fn(),
    save: vi.fn(),
    importImage: vi.fn(),
    readAsset: vi.fn(),
  },
}))

vi.mock('../../components/notifications/useToast', () => ({
  useToast: () => ({ notify: vi.fn() }),
}))

import { pageApi, type CanvasPage as CanvasPageDto } from '../../lib/pageApi'
import { pageLayoutApi } from '../../lib/pageLayoutApi'
import PageEditorPage from './PageEditorPage'

const mockPageApi = vi.mocked(pageApi)
const mockLayoutApi = vi.mocked(pageLayoutApi)

const page1: CanvasPageDto = {
  id: 'pg1',
  project_id: 'p1',
  name: '未命名页面 1',
  created_at: '2024-01-02 00:00:00',
  updated_at: '2024-01-02 00:00:00',
}

const canvasPage: CanvasPage = {
  ...page1,
  background: 'white',
  width: 1200,
  height: 840,
  layout: 'free',
  gridVisible: true,
  gridStyle: 'dots',
  gridSize: 8,
  snap: true,
  guides: true,
  rulers: true,
  columns: 12,
  margin: 24,
  marginTop: 24,
  marginRight: 24,
  marginBottom: 24,
  marginLeft: 24,
  gutter: 16,
  rowHeight: 24,
  userGuides: [],
}

const emptyLayout: PageLayout = { page: canvasPage, nodes: [] }

beforeEach(() => {
  vi.clearAllMocks()
  mockPageApi.list.mockResolvedValue([page1])
  mockLayoutApi.get.mockResolvedValue(emptyLayout)
  mockLayoutApi.save.mockResolvedValue(emptyLayout)
  mockLayoutApi.readAsset.mockResolvedValue('data:image/png;base64,AAA')
})

/** 打开编辑器，并在「组件」页签里放一枚图表组件（选中着）。 */
async function renderChart() {
  const view = render(
    <ThemeProvider>
      <MemoryRouter initialEntries={['/projects/p1/canvas/pg1']}>
        <PageActionsProvider>
          <PageContextProvider>
            {/* 顶栏动作的落点：保存按钮在那一栏里 */}
            <PageActionsSlot />
            {/* 「组件」页签的落点：组件设置面板只画在那里 */}
            <ArtifactsSlot panel="component" />
            <Routes>
              <Route path="/projects/:projectId/canvas/:pageId" element={<PageEditorPage />} />
            </Routes>
          </PageContextProvider>
        </PageActionsProvider>
      </MemoryRouter>
    </ThemeProvider>,
  )
  await screen.findByRole('button', { name: '保存' })
  await waitFor(() => expect(view.container.querySelector('.canvas')).not.toBeNull())
  await addComponent('条形图')
  await waitFor(() =>
    expect(view.container.querySelectorAll('.canvas .node').length).toBeGreaterThan(0),
  )
  return view
}

describe('图表组件右栏：图表类型在样式里，取数叫 Top N（用户 2026-11-19）', () => {
  it('数据页签：数据源 + 行 / 列 / 值 / 筛选 四张分组卡 + Top N，没有画法与说明文案', async () => {
    const viewer = await renderChart()

    expect(screen.getByText('Top N')).toBeInTheDocument()
    expect(screen.getByText('数据源')).toBeInTheDocument()
    expect(screen.getByText('字段配置')).toBeInTheDocument()
    // 四张分组卡（用户 2026-11-19 第二版：参考稿的分组卡 + Eidon 规范）
    const groups = viewer.container.querySelectorAll('.chart-group')
    expect(Array.from(groups).map((g) => g.getAttribute('data-channel'))).toEqual([
      'rows',
      'cols',
      'values',
      'filters',
    ])
    // 卡头是这一组的入口；卡身那枚虚线行说同一个动作
    expect(screen.getByRole('button', { name: '添加行字段' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '选择行字段' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '选择列字段' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '选择值字段' })).toBeInTheDocument()
    // 筛选 2026-11-20 接入：卡头 + 虚线行都是能点的入口（不再灰着写"待接入"）
    const filters = within(groups[3] as HTMLElement)
    expect(filters.getByRole('button', { name: '添加筛选条件' })).toBeInTheDocument()
    expect(filters.getByRole('button', { name: '选择筛选字段' })).toBeInTheDocument()
    expect(groups[3]!.getAttribute('data-pending')).toBeNull()
    // 卡头不写"维度 / 指标 / 条件"这类次要小字
    expect(groups[3]!.querySelector('.chart-group__hint')).toBeNull()
    // 「画法」与两句解释文案都不在数据页签里
    expect(screen.queryByText('画法')).toBeNull()
    expect(screen.queryByText(/换画法不动通道/)).toBeNull()
    expect(screen.queryByText(/分不清维度/)).toBeNull()
    expect(screen.queryByText('取数')).toBeNull()
  })

  it('Top N（2026-11-20）：默认关着只有开关，打开后依次出四行', async () => {
    await renderChart()

    const toggle = screen.getByRole('switch', { name: '启用 Top N' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    // 关着：取前 / 排序指标 / 分组维度 / 排序方向都不出现
    expect(screen.queryByLabelText('Top N 条数')).toBeNull()
    expect(screen.queryByRole('button', { name: '排序指标' })).toBeNull()

    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    // 打开后四行：取前 N 行 / 排序指标 / 分组维度 / 排序方向
    expect(screen.getByLabelText('Top N 条数')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '排序指标' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '分组维度' })).toBeInTheDocument()
    const dir = screen.getByRole('group', { name: '排序方向' })
    expect(within(dir).getByRole('button', { name: '倒序' })).toBeInTheDocument()
    expect(within(dir).getByRole('button', { name: '正序' })).toBeInTheDocument()
    // 没指标时「分组维度」只有"不分组"这一档（行里还没有维度）
    await userEvent.click(screen.getByRole('button', { name: '分组维度' }))
    expect(screen.getAllByRole('option', { name: '不分组' }).length).toBeGreaterThan(0)
  })

  it('样式页签：第一块就是「图表类型」，五档画法都在、点了会改 mark', async () => {
    const viewer = await renderChart()

    // 数据页签里没有「图表类型」
    expect(screen.queryByText('图表类型')).toBeNull()

    await userEvent.click(screen.getByRole('tab', { name: '样式' }))
    expect(screen.getByText('图表类型')).toBeInTheDocument()
    const group = screen.getByRole('group', { name: '图表类型' })
    for (const label of ['柱形', '折线', '面积', '饼图', '表格']) {
      expect(within(group).getByRole('button', { name: label })).toBeInTheDocument()
    }

    await userEvent.click(within(group).getByRole('button', { name: '折线' }))
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(mockLayoutApi.save).toHaveBeenCalled())
    // 落库是 `save(pageId, settings, nodes)`：图表类型写在节点 props.mark 上
    const calls = mockLayoutApi.save.mock.calls
    const nodes = calls[calls.length - 1]![2] as PageNode[]
    const chart = nodes.find((n) => n.kind === 'analysis')!
    expect((chart.props as { mark: string }).mark).toBe('line')
    void viewer
  })
})
