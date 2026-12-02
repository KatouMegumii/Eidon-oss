import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useState } from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type {
  DataPreview,
  VersionProfile,
  PreviewFilter,
  PreviewSort,
} from '../../lib/fileIngestApi'

vi.mock('../../lib/fileIngestApi', () => ({
  fileIngestApi: {
    profileVersion: vi.fn(),
    previewVersionData: vi.fn(),
  },
}))

import { fileIngestApi } from '../../lib/fileIngestApi'
import { DataVersionPreview, PreviewHeader } from './DataVersionPreview'
const mockApi = vi.mocked(fileIngestApi)

const fieldBase = {
  display_format: 'plain' as const,
  display_decimals: 0,
  display_thousands: false,
  null_display: '—',
  display_align: 'auto' as const,
  display_max_len: 0,
  display_prefix: '',
  display_suffix: '',
  display_wrap: false,
  display_unit: 'none' as const,
  display_negative: 'minus' as const,
  display_date_format: 'iso' as const,
  display_boolean_style: 'yesno' as const,
  display_boolean_true: '',
  display_boolean_false: '',
  display_as_text: false,
}

const preview: DataPreview = {
  fields: [
    { name: '月份', dtype: 'string', nullable: true, ...fieldBase },
    { name: '销售额', dtype: 'integer', nullable: true, ...fieldBase },
  ],
  rows: [
    { 月份: '2024-01', 销售额: 12000 },
    { 月份: '2024-02', 销售额: null },
  ],
  total_rows: 2,
}

/** 动态分桶直方图（Data Wrangler 算法：边界取整刻度）。 */
const hist20 = [
  { from: '12000', to: '12005', count: 3 },
  { from: '12005', to: '12010', count: 2 },
  { from: '12010', to: '12015', count: 1 },
  { from: '12015', to: '12020', count: 2 },
  { from: '12020', to: '12025', count: 1 },
  { from: '12025', to: '12030', count: 0 },
  { from: '12030', to: '12035', count: 0 },
  { from: '12035', to: '12040', count: 0 },
  { from: '12040', to: '12045', count: 0 },
  { from: '12045', to: '12050', count: 0 },
  { from: '12050', to: '12055', count: 1 },
  { from: '12055', to: '12060', count: 2 },
  { from: '12060', to: '12065', count: 1 },
  { from: '12065', to: '12070', count: 0 },
  { from: '12070', to: '12075', count: 0 },
  { from: '12075', to: '12080', count: 0 },
  { from: '12080', to: '12085', count: 0 },
  { from: '12085', to: '12090', count: 0 },
  { from: '12090', to: '12095', count: 0 },
  { from: '12095', to: '12100', count: 0 },
]

const profile: VersionProfile = {
  version_id: 'v1',
  row_count: 2,
  field_count: 2,
  quality: [],
  fields: [
    {
      name: '月份',
      dtype: 'string',
      null_count: 0,
      null_ratio: 0,
      unique_count: 2,
      min: null,
      max: null,
      top_values: [
        { value: '2024-01', count: 1 },
        { value: '2024-02', count: 1 },
      ],
      max_len: 7,
      min_len: 4,
      avg_len: 5.5,
      mean: null,
      median: null,
      stddev: null,
      q1: null,
      q3: null,
      sum: null,
      histogram: null,
      bool_true_count: null,
      bool_false_count: null,
    },
    {
      name: '销售额',
      dtype: 'integer',
      null_count: 1,
      null_ratio: 0.5,
      unique_count: 1,
      min: '12000',
      max: '12100',
      top_values: [],
      max_len: null,
      min_len: null,
      avg_len: null,
      mean: 12050,
      median: 12050,
      stddev: 40,
      q1: 12010,
      q3: 12090,
      sum: null,
      histogram: hist20,
      bool_true_count: null,
      bool_false_count: null,
    },
  ],
}

const boolProfile: VersionProfile = {
  ...profile,
  fields: [
    {
      name: '已支付',
      dtype: 'boolean',
      null_count: 0,
      null_ratio: 0,
      unique_count: 2,
      min: null,
      max: null,
      top_values: [
        { value: 'true', count: 3 },
        { value: 'false', count: 1 },
      ],
      max_len: null,
      min_len: null,
      avg_len: null,
      mean: null,
      median: null,
      stddev: null,
      q1: null,
      q3: null,
      sum: null,
      histogram: null,
      bool_true_count: 3,
      bool_false_count: 1,
    },
  ],
}

/** 页面组合：PreviewHeader（标题+控件） + DataVersionPreview（表格）。 */
function PreviewApp({ profile }: { profile?: VersionProfile | null }) {
  const [on, setOn] = useState(true)
  const [ps, setPs] = useState(100)
  const [hl, setHl] = useState<string | null>(null)
  const [sorts, setSorts] = useState<PreviewSort[]>([])
  const [filters, setFilters] = useState<PreviewFilter[]>([])
  return (
    <>
      <div className="test-title-row">
        <PreviewHeader
          title="数据预览"
          profile={profile ?? null}
          profileOn={on}
          onProfileToggle={setOn}
          pageSize={ps}
          onPageSizeChange={setPs}
        />
      </div>
      <DataVersionPreview
        versionId="v1"
        profile={profile ?? null}
        profileOn={on}
        pageSize={ps}
        highlightField={hl}
        onSelectColumn={(name) => setHl((prev) => (prev === name ? null : name))}
        onClearSelection={() => setHl(null)}
        sorts={sorts}
        filters={filters}
        keepMatching={true}
        onSortsChange={setSorts}
        onFiltersChange={setFilters}
      />
    </>
  )
}

function renderPreview(overrides?: { profile?: VersionProfile | null }) {
  mockApi.previewVersionData.mockResolvedValue(preview)
  return render(
    <PreviewApp profile={overrides?.profile === undefined ? profile : overrides.profile} />,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('DataVersionPreview — 一体化列', () => {
  it('renders one column per field: identity + cells (values & null display)', async () => {
    renderPreview()
    // 列头：名称 + dtype 短标签（数据经 200ms debounce 后出现）
    expect(await screen.findByText('月份')).toBeInTheDocument()
    expect(screen.getByText('销售额')).toBeInTheDocument()
    // 列头不再显示 dtype 文字（图标表达类型）
    expect(screen.queryByText('文本')).toBeNull()
    expect(screen.queryByText('整数')).toBeNull()
    // 单元格值（integer plain 格式，无千分位）+ null 占位
    expect(screen.getAllByText('2024-01').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('12000')).toBeInTheDocument()
    expect(screen.getByText('—')).toBeInTheDocument()
  })

  it('Profile 栏1：缺少 / 非重复（绝对值 + 占比）；开关关闭后隐藏', async () => {
    renderPreview()
    // 每列：缺少 N (x%) / 非重复 N (y%)
    await screen.findAllByText(/缺少/)
    expect(screen.getAllByText(/缺少/).length).toBe(2)
    expect(screen.getAllByText(/非重复/).length).toBe(2)
    // 销售额：1 空 → 缺少 1 (50%)；1 唯一 → 非重复 1 (50%)
    const salesCol = document.querySelector('[data-col="销售额"]')
    expect(salesCol?.textContent).toContain('缺少')
    expect(salesCol?.textContent).toContain('1 (50%)')
    expect(salesCol?.textContent).toContain('非重复')
    // 开关关闭 → Profile 隐藏（2026-10-22 起它是共享 `.switch`：role=switch + aria-checked）
    await userEvent.click(screen.getByRole('switch', { name: '字段 Profile' }))
    expect(screen.queryAllByText(/缺少/).length).toBe(0)
  })

  it('数值列：20 桶直方图（hover 显示区间+数量）+ 底部最小/最大刻度', async () => {
    const view = renderPreview()
    await screen.findByText('月份')
    const salesCol = view.container.querySelector('[data-col="销售额"]')
    const bars = salesCol?.querySelectorAll('.cp-hist i') ?? []
    expect(bars.length).toBe(20)
    // hover 整列柱状区（容器级 mousemove 映射到对应桶）→ 浮层区间 + Count
    const hist = salesCol?.querySelector('.cp-hist') as HTMLElement
    // jsdom 无布局：mock rect.width 让 clientX 精确映射到桶 0（12000–12005, count 3）
    hist.getBoundingClientRect = () =>
      ({
        left: 0,
        width: 200,
        top: 0,
        height: 30,
        right: 200,
        bottom: 30,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect
    fireEvent.mouseMove(hist, { clientX: 5, clientY: 200 })
    const tip = document.querySelector('.cp-hist-tip')
    expect(tip?.textContent).toContain('12000 – 12005')
    expect(tip?.textContent).toContain('Count: 3')
    // 底部刻度：最小 / 最大（统计值：不千分位、固定两位小数）
    expect(salesCol?.textContent).toContain('最小 12000.00')
    expect(salesCol?.textContent).toContain('最大 12100.00')
  })

  it('非数值列：Top3 占比图（其余归其他；布尔为 是/否）', async () => {
    const view = renderPreview()
    await screen.findByText('月份')
    // 文本：top_values 前 3 + 其他
    const monthCol = view.container.querySelector('[data-col="月份"]')
    expect(monthCol?.querySelectorAll('.cp-pctrow').length).toBeGreaterThanOrEqual(2)
    expect(monthCol?.textContent).toContain('2024-01')
    expect(monthCol?.textContent).toContain('2024-02')
    // 布尔：是/否占比
    mockApi.previewVersionData.mockResolvedValue({
      fields: [{ name: '已支付', dtype: 'boolean', nullable: true, ...fieldBase }],
      rows: [{ 已支付: true }, { 已支付: false }],
      total_rows: 2,
    })
    const boolView = render(<DataVersionPreview versionId="v1" profile={boolProfile} />)
    await screen.findByText('已支付')
    const boolCol = boolView.container.querySelector('[data-col="已支付"]')
    expect(boolCol?.querySelectorAll('.cp-pctrow').length).toBe(2)
    expect(boolCol?.textContent).toContain('是')
    expect(boolCol?.textContent).toContain('75%')
    expect(boolCol?.textContent).toContain('否')
  })

  it('⋯ 列操作菜单：按升序/降序 → 带 sorts 重新查询', async () => {
    renderPreview()
    await screen.findByRole('button', { name: '列操作 月份' })
    await userEvent.click(screen.getByRole('button', { name: '列操作 月份' }))
    expect(await screen.findByRole('button', { name: '按升序排序' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '按升序排序' }))
    await waitFor(() =>
      expect(mockApi.previewVersionData).toHaveBeenLastCalledWith(
        'v1',
        expect.objectContaining({ sorts: [{ column: '月份', dir: 'asc', nulls_first: false }] }),
      ),
    )
    // 重开菜单：升序那一条仍然标"当前"，但**不靠勾**（原来写的是「✓ 按升序排序」——
    // 勾与 `cam-item--on` 是同一件事说两遍；列头的排序 icon 本来也标着）
    await userEvent.click(screen.getByRole('button', { name: '列操作 月份' }))
    const ascItem = await screen.findByRole('button', { name: '按升序排序' })
    expect(ascItem).toHaveClass('cam-item--on')
    expect(ascItem.textContent).not.toContain('✓')
    await userEvent.click(screen.getByRole('button', { name: '按降序排序' }))
    await waitFor(() =>
      expect(mockApi.previewVersionData).toHaveBeenLastCalledWith(
        'v1',
        expect.objectContaining({ sorts: [{ column: '月份', dir: 'desc', nulls_first: false }] }),
      ),
    )
  })

  it('⋯ 菜单 → 添加筛选器 打开浮层：Show advanced → 选「缺失」→ filterOp=missing 查询', async () => {
    renderPreview()
    await screen.findByRole('button', { name: '列操作 月份' })
    await userEvent.click(screen.getByRole('button', { name: '列操作 月份' }))
    await userEvent.click(screen.getByRole('button', { name: '添加筛选器' }))
    // 浮层打开：筛选顺序 + 显示高级筛选选项
    const menu = await screen.findByRole('menu')
    expect(screen.getByText(/筛选顺序/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '显示高级筛选选项' }))
    // 高级选项：选「缺失」操作符（在筛选浮层内；操作符现在是共享 `Select`）
    await userEvent.click(within(menu).getByRole('button', { name: '筛选操作符' }))
    await userEvent.click(await screen.findByRole('option', { name: '缺失' }))
    await waitFor(() =>
      expect(mockApi.previewVersionData).toHaveBeenLastCalledWith(
        'v1',
        expect.objectContaining({
          filters: [
            { column: '月份', conditions: [{ op: 'missing', value: '', case_sensitive: false }] },
          ],
        }),
      ),
    )
    // 底栏不再显示「×清除」按钮（筛选状态看列头 icon；弹窗的「清除列的所有筛选器」不算底栏按钮）
    expect(screen.queryByRole('button', { name: '清除' })).not.toBeInTheDocument()
  })

  it('单元格对齐遵循字段 display_align 配置（左/中/右）', async () => {
    const centerPreview: DataPreview = {
      ...preview,
      fields: [{ ...preview.fields[0], display_align: 'center' as const }],
      rows: [{ 月份: '居中' }],
      total_rows: 1,
    }
    mockApi.previewVersionData.mockResolvedValue(centerPreview)
    const view = render(<DataVersionPreview versionId="v1" />)
    await screen.findByText('月份')
    expect(view.container.querySelector('.cell--center')).not.toBeNull()
    expect(view.container.querySelector('.cell--num')).toBeNull()
  })

  it('display_wrap=true 的单元格加 data-preview-table__wrap（自动换行），值完整显示不截断', async () => {
    const wrapPreview: DataPreview = {
      ...preview,
      fields: [{ ...preview.fields[0], display_wrap: true as const }],
      rows: [{ 月份: '这是一段很长的文本需要自动换行显示不截断' }],
      total_rows: 1,
    }
    mockApi.previewVersionData.mockResolvedValue(wrapPreview)
    const view = render(<DataVersionPreview versionId="v1" />)
    await screen.findByText('月份')
    const cell = view.container.querySelector('[data-col="月份"] .cell') as HTMLElement
    expect(cell.classList.contains('data-preview-table__wrap')).toBe(true)
    expect(cell.textContent).toBe('这是一段很长的文本需要自动换行显示不截断')
  })

  it('display_valign 生效：居中/底部单元格带对应垂直对齐类', async () => {
    const centerPreview: DataPreview = {
      ...preview,
      fields: [{ ...preview.fields[0], display_valign: 'center' as const }],
      rows: [{ 月份: '值' }],
      total_rows: 1,
    }
    mockApi.previewVersionData.mockResolvedValueOnce(centerPreview)
    const view = render(<DataVersionPreview versionId="v1" />)
    await screen.findByText('月份')
    const cell = view.container.querySelector('[data-col="月份"] .cell') as HTMLElement
    expect(cell.classList.contains('data-preview-table__valign-center')).toBe(true)
    expect(cell.classList.contains('data-preview-table__valign-top')).toBe(false)
  })

  it('右键单元格弹出复制菜单（复制单元格 / 复制整行），复制后保留选中 + 右下角通知', async () => {
    const view = renderPreview()
    await screen.findByText('月份')
    const cell = view.container.querySelector('[data-col="月份"] .cell') as HTMLElement
    fireEvent.contextMenu(cell)
    expect(screen.getByText('复制单元格')).toBeInTheDocument()
    expect(screen.getByText('复制整行')).toBeInTheDocument()
    // 右键直接选中该单元格（蓝框），不做 toggle
    expect(cell.classList.contains('cell--selected')).toBe(true)
    // 再次右键同一格 → 选中样式不被取消
    fireEvent.contextMenu(cell)
    expect(cell.classList.contains('cell--selected')).toBe(true)
    // 复制单元格 → 选中保留 + 右下角通知出现
    await userEvent.click(screen.getByText('复制单元格'))
    expect(cell.classList.contains('cell--selected')).toBe(true)
    expect(screen.getByRole('status').textContent).toBe('已复制单元格')
    // 点击其他单元格可选中（toggle）
    const cell2 = view.container.querySelectorAll('[data-col="月份"] .cell')[1] as HTMLElement
    await userEvent.click(cell2)
    expect(cell2.classList.contains('cell--selected')).toBe(true)
  })

  it('列宽估算用格式化后的最大/最小文本（big amount 不折叠）', async () => {
    const bigAmount: VersionProfile = {
      ...profile,
      fields: [
        {
          name: '销售额',
          dtype: 'integer',
          null_count: 1,
          null_ratio: 0.5,
          unique_count: 1,
          min: '1234567890123.456',
          max: '9876543210987.654',
          top_values: [],
          max_len: null,
          min_len: null,
          avg_len: null,
          mean: 5e12,
          median: 5e12,
          stddev: 1e12,
          q1: 4e12,
          q3: 6e12,
          sum: 5e13,
          histogram: [1, 2, 3, 2, 1, 0, 0, 0, 0, 0, 1, 2, 1, 0, 0, 0, 0, 0, 0, 0].map((n, i) => ({
            from: String(i),
            to: String(i + 1),
            count: n,
          })),
          bool_true_count: null,
          bool_false_count: null,
        },
      ],
    }
    mockApi.previewVersionData.mockResolvedValue({
      fields: [{ name: '销售额', dtype: 'integer', nullable: true, ...fieldBase }],
      rows: [{ 销售额: 1234567890123 }],
      total_rows: 1,
    })
    const view = render(<DataVersionPreview versionId="v1" profile={bigAmount} />)
    await screen.findByText('销售额', { selector: '.col-identity__name' })
    const col = view.container.querySelector('[data-col="销售额"]') as HTMLElement
    // 格式化后 '最大 9,876,543,210,987.65'(19 字符) → 估算宽 = 19×8 + 24 = 176+
    expect(parseInt(col.style.width)).toBeGreaterThan(170)
  })

  it('双击列头自动扩展列宽（Data Wrangler max-content 语义）', async () => {
    const view = renderPreview()
    await screen.findByText('月份', { selector: '.col-identity__name' })
    const col = view.container.querySelector('[data-col="月份"]') as HTMLElement
    const before = parseInt(col.style.width)
    // 先用手柄拖宽（超出内容估算宽）
    const handle = col.querySelector('.preview-col-resize') as HTMLElement
    // 拖动走共享的 `useSplitter`：它用 `setPointerCapture` 把 move/up 收回元素自己身上
    // （jsdom 没有隐式捕获，所以这里要把事件派发在把手上，跟真实浏览器的落点一致）。
    handle.dispatchEvent(new MouseEvent('pointerdown', { clientX: 200, bubbles: true }))
    handle.dispatchEvent(new MouseEvent('pointermove', { clientX: 400, bubbles: true }))
    handle.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    await waitFor(() => expect(parseInt(col.style.width)).toBeGreaterThan(before))
    // 双击列头 → 恢复内容宽度（Data Wrangler max-content 语义）
    const identity = col.querySelector('.col-identity') as HTMLElement
    fireEvent.doubleClick(identity)
    await waitFor(() => expect(parseInt(col.style.width)).toBe(before))
  })

  it('点击列头 ⋮ 列操作按钮不取消列选中', async () => {
    const view = renderPreview()
    await screen.findByText('月份')
    const col = view.container.querySelector('[data-col="月份"]') as HTMLElement
    // 点列名选中整列
    await userEvent.click(col.querySelector('.col-identity__name') as HTMLElement)
    // 点 ⋮ 列操作按钮 → 打开菜单，但列选中不应被清除
    await userEvent.click(col.querySelector('[title="列操作"]') as HTMLElement)
    expect(col.classList.contains('preview-col--highlight')).toBe(true)
    // 点菜单内「按升序排序」→ 仍不取消
    await userEvent.click(screen.getByRole('button', { name: '按升序排序' }))
    expect(col.classList.contains('preview-col--highlight')).toBe(true)
  })

  it('拖拽列右缘可手动调整列宽（覆盖估算值）', async () => {
    const view = renderPreview()
    await screen.findByText('月份')
    const col = view.container.querySelector('[data-col="月份"]') as HTMLElement
    const before = parseInt(col.style.width)
    const handle = col.querySelector('.preview-col-resize') as HTMLElement
    // 同上：move/up 落在把手上（指针捕获的落点）
    handle.dispatchEvent(new MouseEvent('pointerdown', { clientX: 200, bubbles: true }))
    handle.dispatchEvent(new MouseEvent('pointermove', { clientX: 260, bubbles: true }))
    handle.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    await waitFor(() => expect(parseInt(col.style.width)).toBe(before + 60))
    // 再次拖拽（手动值基础上）
    handle.dispatchEvent(new MouseEvent('pointerdown', { clientX: 260, bubbles: true }))
    handle.dispatchEvent(new MouseEvent('pointermove', { clientX: 230, bubbles: true }))
    handle.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    await waitFor(() => expect(parseInt(col.style.width)).toBe(before + 30))
  })

  it('列选中与单元格选中互斥', async () => {
    const view = renderPreview()
    await screen.findByText('月份')
    const col = view.container.querySelector('[data-col="月份"]') as HTMLElement
    const cell = col.querySelector('.cell') as HTMLElement
    // 点击列名 → 整列浅灰
    fireEvent.click(col.querySelector('.col-identity__name') as HTMLElement)
    expect(col.classList.contains('preview-col--highlight')).toBe(true)
    // 选中单元格 → 列选中被取消（互斥）
    fireEvent.click(cell)
    expect(col.classList.contains('preview-col--highlight')).toBe(false)
    expect(cell.classList.contains('cell--selected')).toBe(true)
    // 再选列 → 单元格选中被取消（互斥）
    fireEvent.click(col.querySelector('.col-identity__name') as HTMLElement)
    expect(cell.classList.contains('cell--selected')).toBe(false)
    expect(col.classList.contains('preview-col--highlight')).toBe(true)
  })

  it('字段隐藏后自动清理失效的排序/筛选（避免后端「未知字段」报错）', async () => {
    mockApi.previewVersionData.mockResolvedValueOnce(preview).mockResolvedValueOnce({
      ...preview,
      fields: [preview.fields[1]], // 「月份」被隐藏
      rows: [{ 销售额: 12000 }],
      total_rows: 1,
    })
    function SortHarness() {
      const [sorts, setSorts] = useState<PreviewSort[]>([])
      return (
        <DataVersionPreview
          versionId="v1"
          profile={profile}
          sorts={sorts}
          filters={[]}
          keepMatching={true}
          onSortsChange={setSorts}
          onFiltersChange={() => {}}
        />
      )
    }
    const view = render(<SortHarness />)
    await screen.findByRole('button', { name: '列操作 月份' })
    await userEvent.click(screen.getByRole('button', { name: '列操作 月份' }))
    await userEvent.click(screen.getByRole('button', { name: '按升序排序' }))
    await waitFor(() =>
      expect(mockApi.previewVersionData).toHaveBeenLastCalledWith(
        'v1',
        expect.objectContaining({
          sorts: expect.arrayContaining([expect.objectContaining({ column: '月份' })]),
        }),
      ),
    )
    // 字段编辑（schemaVersion bump）→ 新 schema 不含「月份」→ 排序被自动清理
    view.rerender(
      <DataVersionPreview
        versionId="v1"
        profile={profile}
        schemaVersion={1}
        sorts={[]}
        filters={[]}
        keepMatching={true}
        onSortsChange={() => {}}
        onFiltersChange={() => {}}
      />,
    )
    await waitFor(() =>
      expect(mockApi.previewVersionData).toHaveBeenLastCalledWith(
        'v1',
        expect.objectContaining({ sorts: [] }),
      ),
    )
  })

  it('无 profile 数据时不显示 Profile 控件（AddDatasetModal 场景）', async () => {
    renderPreview({ profile: null })
    expect(await screen.findByText('月份')).toBeInTheDocument()
    expect(screen.queryByText('字段 Profile')).toBeNull()
  })
})
