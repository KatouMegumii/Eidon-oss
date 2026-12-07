import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import { renderWithQuery } from '../../test/renderWithQuery.testkit'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { ThemeProvider } from '../../context/ThemeContext'
import { PageActionsProvider, PageActionsSlot } from '../../components/layout/PageActions'
import type { Project } from '../../lib/projectApi'
import type { DatasetSummary } from '../../lib/datasetApi'

vi.mock('../../lib/projectApi', () => ({
  projectApi: {
    create: vi.fn(),
    list: vi.fn(),
    open: vi.fn(),
    rename: vi.fn(),
    delete: vi.fn(),
  },
}))

vi.mock('../../lib/datasetApi', () => ({
  datasetApi: {
    list: vi.fn(),
    listAll: vi.fn(),
    get: vi.fn(),
    usage: vi.fn(),
    addLink: vi.fn(),
    removeLink: vi.fn(),
    create: vi.fn(),
    createWorkspace: vi.fn(),
    createVersion: vi.fn(),
    deleteCreatingVersion: vi.fn(),
    deleteDatasetWithoutVersions: vi.fn(),
    rename: vi.fn(),
    archive: vi.fn(),
    remove: vi.fn(),
  },
}))

vi.mock('../../lib/fileIngestApi', () => ({
  fileIngestApi: {
    pickFile: vi.fn(),
    xlsxSheets: vi.fn(),
    previewFile: vi.fn(),
    previewPaste: vi.fn(),
    startFileImport: vi.fn(),
    startPasteImport: vi.fn(),
    previewVersionData: vi.fn().mockResolvedValue({ fields: [], rows: [] }),
  },
  defaultImportConfig: () => ({ header_row: 1, data_start_row: 2, fields: [] }),
}))

vi.mock('../../lib/importJobApi', () => ({
  importJobApi: {
    listForProject: vi.fn(),
    listAll: vi.fn().mockResolvedValue([]),
    cancel: vi.fn(),
    list: vi.fn(),
    start: vi.fn(),
    get: vi.fn(),
  },
}))

vi.mock('../../lib/pageApi', () => ({
  pageApi: {
    create: vi.fn(),
    list: vi.fn().mockResolvedValue([]),
    rename: vi.fn(),
    remove: vi.fn(),
  },
}))

import { projectApi } from '../../lib/projectApi'
const mockProjectApi = vi.mocked(projectApi)

import { datasetApi } from '../../lib/datasetApi'
const mockDatasetApi = vi.mocked(datasetApi)

import { pageApi, type CanvasPage } from '../../lib/pageApi'
const mockPageApi = vi.mocked(pageApi)

import { useDatasetStore } from '../../store/datasetStore'

const page1: CanvasPage = {
  id: 'pg1',
  project_id: 'p1',
  name: '经营看板',
  created_at: '2024-01-02 00:00:00',
  updated_at: '2024-01-03 00:00:00',
}

const p1: Project = {
  id: 'p1',
  name: '暑期经营洞察',
  description: '暑期经营分析项目',
  created_at: '2024-01-01 00:00:00',
  updated_at: '2024-01-01 00:00:00',
  last_opened_at: null,
}

const dsReady: DatasetSummary = {
  id: 'd1',
  name: '经营明细',
  source_kind: 'file',
  latest_version_id: 'v1',
  latest_version_num: 1,
  latest_status: 'ready',
  import_status: 'completed',
  latest_row_count: 1200,
  field_count: 8,
  updated_at: '2024-01-02 00:00:00',
  reference_count: 1,
  referenced_by_project_names: ['暑期经营洞察'],
}

const dsCreating: DatasetSummary = {
  id: 'd2',
  name: '待导入',
  source_kind: 'manual',
  latest_version_id: null,
  latest_version_num: null,
  latest_status: null,
  import_status: null,
  latest_row_count: null,
  field_count: null,
  updated_at: '2024-01-02 00:00:00',
  reference_count: 1,
  referenced_by_project_names: ['暑期经营洞察'],
}

beforeEach(() => {
  vi.clearAllMocks()
  // 项目列表现在是这一页自己的 query（与外壳共用）：默认读回 p1
  mockProjectApi.list.mockResolvedValue([p1])
  useDatasetStore.setState({})
  // 每个用例都从"页面列表读回来了、只是空的"开始：`clearAllMocks` 不会撤销
  // 上一个用例设过的 `mockRejectedValue`（那是实现，不是调用记录）。
  mockPageApi.list.mockResolvedValue([])
})

/** 顶栏动作槽位内的查询：页面里的空态 CTA 与顶栏按钮同名（同一个动作）。 */
function topbar() {
  return within(screen.getByTestId('topbar-actions'))
}

async function renderOverview(path = '/projects/p1') {
  const ProjectOverview = (await import('./ProjectOverview')).default
  const view = renderWithQuery(
    <ThemeProvider>
      <MemoryRouter initialEntries={[path]}>
        <PageActionsProvider>
          <div data-testid="topbar-actions">
            <PageActionsSlot />
          </div>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectOverview />} />
            <Route path="/projects/:projectId/canvas/:pageId" element={<div>页面编辑器</div>} />
            <Route path="/datasets" element={<div>数据集列表页</div>} />
            <Route path="/datasets/:datasetId" element={<div>数据集详情页</div>} />
          </Routes>
        </PageActionsProvider>
      </MemoryRouter>
    </ThemeProvider>,
  )
  // 等首屏数据真的落地（骨架屏撤下）。原来这里只冲两轮微任务，碰巧够用；
  // 页面列表也走 query 之后（2026-11-04）缓存通知的批量派发要多等一拍，两轮就不够了。
  await waitFor(() => expect(screen.queryByRole('status', { name: '加载项目' })).toBeNull())
  return view
}

describe('ProjectOverview — project context / error', () => {
  it('renders with an empty project list once projects load', async () => {
    // 项目列表是空的，页面照样渲染（没有项目级的加载转圈）。
    mockProjectApi.list.mockResolvedValue([])
    await renderOverview()
    expect(topbar().getByRole('button', { name: '引用数据集' })).toBeInTheDocument()
  })

  it('shows an error state when the project is missing and the project list failed to load', async () => {
    mockProjectApi.list.mockRejectedValue(new Error('network'))
    await renderOverview()

    expect(await screen.findByText('加载项目失败')).toBeInTheDocument()
  })
})

describe('ProjectOverview — mockup layout', () => {
  it('区块顺序：页面 → 引用数据集（分析那一段已随功能停用删掉）', async () => {
    mockProjectApi.list.mockResolvedValue([p1])
    mockDatasetApi.list.mockResolvedValue([])
    await renderOverview()

    const headings = screen.getAllByRole('heading').map((h) => h.textContent)
    expect(headings).toEqual(['页面', '本项目引用数据集'])
    // 占位卡片与它的假数据一起消失
    expect(screen.queryByRole('heading', { name: '最近页面' })).toBeNull()
    expect(screen.queryByText('销售分析')).toBeNull()
    expect(screen.queryByText('创建空白页面')).not.toBeInTheDocument()
  })

  it('空区块写"暂无 X"，并给一个主按钮把人送到创建动作上', async () => {
    mockProjectApi.list.mockResolvedValue([p1])
    mockDatasetApi.list.mockResolvedValue([])
    await renderOverview()

    expect(screen.getByText('暂无页面')).toBeInTheDocument()
    expect(screen.getByText('暂无已引用的数据集')).toBeInTheDocument()

    for (const name of ['新建页面', '引用数据集']) {
      const cta = screen
        .getAllByRole('button', { name })
        .find((b) => b.classList.contains('btn--primary'))
      expect(cta, `${name} 缺少蓝色主按钮`).toBeTruthy()
    }
  })

  it('渲染真实页面：计数、行、点开进页面编辑器', async () => {
    mockProjectApi.list.mockResolvedValue([p1])
    mockDatasetApi.list.mockResolvedValue([])
    mockPageApi.list.mockResolvedValue([page1])
    await renderOverview()

    expect(await screen.findByText('1 个')).toBeInTheDocument()
    expect(screen.getByText('经营看板')).toBeInTheDocument()
    // 有页面时不再出现空态
    expect(screen.queryByText('暂无页面')).not.toBeInTheDocument()

    await userEvent.click(screen.getByText('经营看板'))
    expect(await screen.findByText('页面编辑器')).toBeInTheDocument()
  })

  it('「创建空白页面」真的建一页并进它的编辑器（名字由后端自动编号）', async () => {
    mockProjectApi.list.mockResolvedValue([p1])
    mockDatasetApi.list.mockResolvedValue([])
    mockPageApi.create.mockResolvedValue({ ...page1, id: 'pg_new', name: '未命名页面 1' })
    await renderOverview()

    await userEvent.click(topbar().getByRole('button', { name: '新建页面' }))
    const item = await screen.findByRole('menuitem', { name: /创建空白页面/ })
    expect(item).not.toBeDisabled()
    await userEvent.click(item)

    // 不传名字 → 后端按「未命名页面 N」编号
    expect(mockPageApi.create).toHaveBeenCalledWith('p1', undefined)
    expect(await screen.findByText('页面编辑器')).toBeInTheDocument()
  })

  it('页面列表读失败时如实报错并给重试（不伪装成"暂无页面"）', async () => {
    mockProjectApi.list.mockResolvedValue([p1])
    mockDatasetApi.list.mockResolvedValue([])
    mockPageApi.list.mockRejectedValue(new Error('读取页面失败：数据库不可用'))
    await renderOverview()

    expect(await screen.findByText('读取页面失败：数据库不可用')).toBeInTheDocument()
    expect(screen.queryByText('暂无页面')).not.toBeInTheDocument()
  })

  it('renders referenced datasets as rows and deep-links to the dataset detail', async () => {
    mockProjectApi.list.mockResolvedValue([p1])
    mockDatasetApi.list.mockResolvedValue([dsReady, dsCreating])
    await renderOverview()

    // 数据集 header shows the reference count.
    expect(await screen.findByText('2 个项目引用')).toBeInTheDocument()
    // Dataset rows are present.
    expect(screen.getByText('经营明细')).toBeInTheDocument()
    expect(screen.getByText('待导入')).toBeInTheDocument()

    // The three-dot more icon is gone; each row has a real 取消引用 button.
    expect(screen.getAllByRole('button', { name: /取消引用/ }).length).toBe(2)

    // Clicking a dataset row navigates to the dataset detail page (no drawer).
    await userEvent.click(screen.getByText('经营明细'))
    expect(await screen.findByText('数据集详情页')).toBeInTheDocument()
    expect(screen.queryByText('项目数据')).not.toBeInTheDocument()
  })

  it('取消引用 shows a confirm dialog and removes the link on confirm', async () => {
    mockProjectApi.list.mockResolvedValue([p1])
    mockDatasetApi.list.mockResolvedValue([dsReady])
    mockDatasetApi.removeLink.mockResolvedValue(true)
    await renderOverview()

    const unlink = await screen.findByRole('button', { name: '取消引用 经营明细' })
    // Icon-only: no visible 取消引用 text inside the row button.
    expect(unlink.textContent).toBe('')

    await userEvent.click(unlink)
    // Second-chance confirm dialog appears; removeLink is NOT called yet.
    expect(await screen.findByText(/确认取消引用数据集/)).toBeInTheDocument()
    expect(mockDatasetApi.removeLink).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: '确认' }))
    expect(mockDatasetApi.removeLink).toHaveBeenCalledWith('p1', 'd1')

    // Row click did not fire navigation — still on overview.
    expect(screen.queryByText('数据集详情页')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '页面', hidden: true })).toBeInTheDocument()
  })

  it('顶栏两个纯图标动作：引用数据集 / 新建页面', async () => {
    mockProjectApi.list.mockResolvedValue([p1])
    mockDatasetApi.list.mockResolvedValue([dsReady])
    mockDatasetApi.listAll.mockResolvedValue([])
    await renderOverview()

    const addDataset = topbar().getByRole('button', { name: '引用数据集' })
    const newPage = topbar().getByRole('button', { name: '新建页面' })
    for (const btn of [addDataset, newPage]) {
      expect(btn).toHaveClass('topbar-icon-btn')
    }

    // 顺序：先有数据 → 最后排版（"新建分析"那枚随分析功能停用一起删了）
    expect(
      within(screen.getByTestId('topbar-actions'))
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual(['引用数据集', '新建页面', '导出项目'])

    // 引用数据集 opens the reference picker (existing datasets), not the wizard.
    await userEvent.click(addDataset)
    expect(await screen.findByText('引用数据集')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新建数据集' })).toBeInTheDocument()

    // Close the modal so the page body is not covered by the overlay.
    await userEvent.click(screen.getByRole('button', { name: '关闭' }))

    // 新建页面 opens a dropdown: 空白页面已实现，模板 / AI 仍是门槛。
    await userEvent.click(newPage)
    expect(await screen.findByRole('menu', { name: '新建页面' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: /创建空白页面/ })).not.toBeDisabled()
    expect(screen.getByRole('menuitem', { name: /使用模板/ })).toBeDisabled()
    expect(screen.getByRole('menuitem', { name: /AI 模式/ })).toBeDisabled()
    // 「后续步骤开放」只挂在两枚门槛上——空白页面那枚不许再写着它
    expect(screen.getAllByText('后续步骤开放')).toHaveLength(2)

    // 点外面关（`Menu` 的点外面关闭；原来是一层全屏遮罩）
    await userEvent.click(document.body)
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
  })

  it('页面空态的「新建页面」在按钮下方开同一套菜单（不会飞到顶栏去）', async () => {
    mockProjectApi.list.mockResolvedValue([p1])
    mockDatasetApi.list.mockResolvedValue([])
    await renderOverview()

    const cta = screen
      .getAllByRole('button', { name: '新建页面' })
      .find((b) => b.classList.contains('btn--primary')) as HTMLElement

    // jsdom 不做布局（rect 全是 0）：给两枚触发器各一个位置，断言菜单贴住的是**点下的那一枚**
    // （Base UI 的定位层把位置写成 `transform: translate(x, y)`：x = 按钮左缘；
    // y 只断言贴着按钮 —— jsdom 里裁剪祖先的尺寸全是 0，上下会被翻面，翻不翻要真机看）。
    const at = (el: HTMLElement, left: number, top: number) =>
      vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
        left,
        top,
        right: left + 100,
        bottom: top + 30,
        width: 100,
        height: 30,
        x: left,
        y: top,
        toJSON: () => ({}),
      } as DOMRect)
    const topbarBtn = topbar().getByRole('button', { name: '新建页面' })
    at(topbarBtn, 600, 10)
    at(cta, 300, 400)
    const translate = () => {
      const layer = screen.getByRole('menu', { name: '新建页面' }).parentElement!
      const m = /translate\(\s*([-\d.]+)px,\s*([-\d.]+)px\)/.exec(layer.style.transform)
      return m ? { x: Number(m[1]), y: Number(m[2]) } : null
    }
    const near = (top: number) => (p: { x: number; y: number } | null) =>
      p !== null && (p.y === top + 30 + 4 || p.y === top - 4)

    await userEvent.click(cta)
    await waitFor(() => expect(translate()?.x).toBe(300))
    expect(near(400)(translate())).toBe(true)

    await userEvent.click(document.body)
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    await userEvent.click(topbarBtn)
    await waitFor(() => expect(translate()?.x).toBe(600))
    expect(near(10)(translate())).toBe(true)
  })

  it('引用数据集 → 新增数据集 打开来源弹窗；关闭后回到引用弹窗', async () => {
    mockProjectApi.list.mockResolvedValue([p1])
    mockDatasetApi.list.mockResolvedValue([])
    mockDatasetApi.listAll.mockResolvedValue([])
    await renderOverview()

    await userEvent.click(topbar().getByRole('button', { name: '引用数据集' }))
    expect(await screen.findByRole('dialog', { name: '引用数据集' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '新建数据集' }))
    expect(await screen.findByText('选择数据来源')).toBeInTheDocument()
    // 「复合数据集」与文件 / 粘贴 / 插件来源并列在同一条来源清单里——数据从别的数据集
    // 算出来，和"从哪导入"回答的是同一个问题。
    expect(screen.getByRole('button', { name: /复合数据集/ })).toBeInTheDocument()

    // Closing the source picker returns to the 引用数据集 modal, not the page.
    await userEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(await screen.findByRole('button', { name: '新建数据集' })).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: '引用数据集' })).toBeInTheDocument()
  })

  it('引用数据集 → 新增数据集 选来源后打开向导', async () => {
    mockProjectApi.list.mockResolvedValue([p1])
    mockDatasetApi.list.mockResolvedValue([])
    mockDatasetApi.listAll.mockResolvedValue([])
    await renderOverview()

    await userEvent.click(topbar().getByRole('button', { name: '引用数据集' }))
    expect(await screen.findByRole('dialog', { name: '引用数据集' })).toBeInTheDocument()

    // 新增数据集 asks for the import source first (same modal as the empty
    // state), then opens the create-dataset wizard prefilled with that source.
    await userEvent.click(screen.getByRole('button', { name: '新建数据集' }))
    expect(await screen.findByText('选择数据来源')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /本地文件/ }))
    expect(await screen.findByRole('button', { name: '选择文件' })).toBeInTheDocument()
    // Still on the overview: the section heading remains in the document.
    expect(screen.getByRole('heading', { name: '页面', hidden: true })).toBeInTheDocument()
  })

  it('引用数据集 opens a preview on row click and 确认导入 references it', async () => {
    mockProjectApi.list.mockResolvedValue([p1])
    mockDatasetApi.list.mockResolvedValue([])
    mockDatasetApi.listAll.mockResolvedValue([dsReady, dsCreating])
    mockDatasetApi.addLink.mockResolvedValue(undefined)
    await renderOverview()

    await userEvent.click(topbar().getByRole('button', { name: '引用数据集' }))
    expect(await screen.findByRole('dialog', { name: '引用数据集' })).toBeInTheDocument()

    // Icon-only buttons with aria labels.
    const addBtn = await screen.findByRole('button', { name: '引用 经营明细' })
    expect(addBtn.textContent).toBe('')

    // Clicking the row (name) opens the preview modal, not a direct add.
    await userEvent.click(screen.getByText('经营明细'))
    expect(await screen.findByText('预览：经营明细')).toBeInTheDocument()
    expect(mockDatasetApi.addLink).not.toHaveBeenCalled()

    // 确认引用 references the dataset and returns to the picker.
    await userEvent.click(screen.getByRole('button', { name: '确认引用' }))
    expect(mockDatasetApi.addLink).toHaveBeenCalledWith('p1', 'd1')

    // Back in the picker, the row shows the undo button (green check).
    expect(await screen.findByRole('button', { name: '撤销引用 经营明细' })).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: '引用数据集' })).toBeInTheDocument()
  })
})
