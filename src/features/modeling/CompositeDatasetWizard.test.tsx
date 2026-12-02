import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { DatasetSummary, DatasetVersion } from '../../lib/datasetApi'

vi.mock('../import/SqlMonacoEditor', async () => {
  const { forwardRef, useEffect, useImperativeHandle } = await import('react')
  return {
    SqlMonacoEditor: forwardRef(function MockSqlEditor(
      props: {
        value: string
        onChange: (v: string) => void
        onReady?: () => void
        tables?: Array<{ name: string; columns: string[] }>
        dialect?: string
        compact?: boolean
        diagnostics?: boolean
      },
      ref,
    ) {
      const { value, onChange, onReady } = props
      editorProps.current = props
      useImperativeHandle(ref, () => ({ format: vi.fn(), insertText: insertSpy }), [])
      // 真的编辑器实例建好时会回调 onReady（宿主要靠它补插待插入的字段）
      useEffect(() => {
        onReady?.()
      }, [onReady])
      // "表达式"这一档（卡片里的小编辑器 / 看这一列 SQL 那个窗口）的无障碍名跟整条 SQL 那段
      // 区分开——同一弹窗里两处都可能出现
      const expressionLike = props.compact === true || props.diagnostics === false
      return (
        <textarea
          aria-label={expressionLike ? '表达式' : 'SQL'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )
    }),
  }
})

vi.mock('../../lib/datasetApi', () => ({
  datasetApi: { listAll: vi.fn(), listVersions: vi.fn(), listVersionFields: vi.fn() },
}))

vi.mock('../../lib/sqlApi', () => ({
  sqlApi: { run: vi.fn(), project: vi.fn(), compile: vi.fn() },
}))

vi.mock('../../lib/modelApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/modelApi')>()
  return {
    ...actual,
    modelApi: {
      createComposite: vi.fn(),
      run: vi.fn(),
      outputOrigins: vi.fn(),
      // 第二步问"这些列能继承到什么显示格式"：默认没有继承（就是 dtype 默认）
      outputDisplays: vi.fn().mockResolvedValue({}),
    },
  }
})

import { datasetApi } from '../../lib/datasetApi'
import { modelApi } from '../../lib/modelApi'
import { sqlApi } from '../../lib/sqlApi'
import { CompositeDatasetWizard } from './CompositeDatasetWizard'
import { renderWithQuery } from '../../test/renderWithQuery.testkit'

const mockDataset = vi.mocked(datasetApi)
const mockModel = vi.mocked(modelApi)
const mockSql = vi.mocked(sqlApi)

/**
 * 走完最后一页：点「导入」以后不再直接提交，而是先弹出核对卡（名称 / 来源 / 规模），
 * 在卡上按「确认」才真的建数据集。
 */
async function confirmImport(scope: HTMLElement) {
  await userEvent.click(within(scope).getByRole('button', { name: '导入' }))
  // 核对卡是嵌套的模态：挂在向导那层的 portal 里（不在向导卡片的 DOM 里），按可访问的那张找
  await userEvent.click(screen.getByRole('button', { name: '确认' }))
}

/** 点左侧字段 → 往 SQL 光标处插引用（这条路径要有断言，否则坏了没人知道）。 */
const { insertSpy } = vi.hoisted(() => ({ insertSpy: vi.fn() }))

/** 编辑器收到的 props（补全数据 `tables` 在这里，要能断言）。 */
const editorProps = vi.hoisted(() => ({
  current: null as null | { tables?: Array<{ name: string; columns: string[] }>; dialect?: string },
}))

const datasets = [
  // latest_version_id 是真的：d1 的最新 ready 版本是 v2（选择数据源默认就加它）
  { id: 'd1', name: '订单明细', source_kind: 'file', latest_version_id: 'v2' },
  { id: 'd2', name: '会员明细', source_kind: 'file', latest_version_id: 'w1' },
] as unknown as DatasetSummary[]

const versionsByDataset: Record<string, DatasetVersion[]> = {
  d1: [
    { id: 'v1', dataset_id: 'd1', version_num: 1, status: 'ready', row_count: 10 },
    { id: 'v2', dataset_id: 'd1', version_num: 2, status: 'ready', row_count: 20 },
  ] as unknown as DatasetVersion[],
  d2: [
    { id: 'w1', dataset_id: 'd2', version_num: 1, status: 'ready', row_count: 30 },
    { id: 'w2', dataset_id: 'd2', version_num: 2, status: 'creating', row_count: null },
  ] as unknown as DatasetVersion[],
}

const previewOk = {
  data: {
    version_id: 'v1',
    // 产物的列 = 生成的 SQL 的 SELECT 清单：主表的列（站点、会员ID）+ 第二份来源的列（城市）
    columns: [
      { name: '站点', dtype: 'string', kind: 'dimension' as const },
      { name: '会员ID', dtype: 'string', kind: 'dimension' as const },
      { name: '城市', dtype: 'string', kind: 'dimension' as const },
    ],
    rows: [
      ['APP', 'M-1', '北京'],
      ['WEB', 'M-2', '上海'],
    ],
    run: { status: 'succeeded', row_count: 2, elapsed_ms: 5, limit: 200 },
    quality: [],
  },
  issues: [],
}

/** 每一列给一个固定值：断言"数据出来了"用它（真后端当然是从数据里读的）。 */
const CELLS: Record<string, string> = { 站点: 'APP', 会员ID: 'M-1', 城市: '北京', 两倍站点: '2' }

/**
 * 生成的 SQL 里 SELECT 清单的那几个**产物列名**。
 *
 * 用真 SQL 推一遍（而不是让 mock 写死几个列名）："勾掉一列之后第二步不该有它""改名之后
 * 第二步显示的是新名字"这类判据，靠写死的 mock 根本测不出来——真后端返回的正是这段 SQL
 * 产出的列。每一项要么是 `… AS "名字"`，要么就是末尾那个 `"列名"`。
 */
function productNamesFromSql(sql: string): string[] {
  const from = sql.indexOf('SELECT')
  const to = sql.indexOf('\nFROM')
  if (from < 0 || to < 0) return []
  return sql
    .slice(from + 'SELECT'.length, to)
    .split(',\n')
    .map((item) => item.trim())
    .filter((item) => item !== '' && !item.startsWith('--'))
    .map((item) => {
      const aliased = /AS\s+"([^"]+)"\s*$/.exec(item)
      if (aliased) return aliased[1]
      const quoted = item.match(/"([^"]+)"/g)
      return quoted ? quoted[quoted.length - 1].replace(/"/g, '') : item
    })
}

/** 预览的 mock：列 = 这段 SQL 产出的列，固定两行（值取 `CELLS`）。 */
function previewForSql(sql: string) {
  const names = productNamesFromSql(sql)
  // 手写 SQL 推不出来（`SELECT *`、多行写法…）→ 退回固定那份：那一支的列由 SQL 正文决定，
  // 后端扫描/mock 说了算，这个小函数只负责"可视化生成的那段 SQL"
  if (names.length === 0) return previewOk
  return {
    data: {
      version_id: 'v1',
      columns: names.map((name) => ({ name, dtype: 'string', kind: 'dimension' as const })),
      rows: [0, 1].map((i) => names.map((name) => `${CELLS[name] ?? name}${i === 0 ? '' : i}`)),
      run: { status: 'succeeded', row_count: 2, elapsed_ms: 5, limit: 200 },
      quality: [],
    },
    issues: [],
  }
}

function renderWizard(projectId: string | null = null) {
  const onCreated = vi.fn()
  renderWithQuery(
    <CompositeDatasetWizard projectId={projectId} onClose={() => {}} onCreated={onCreated} />,
  )
  return { onCreated }
}

/** 最近一次预览真正执行的 SQL（可视化那条路生成的 SQL 只在内部用，不进编辑器）。 */
function lastPreviewSql(): string {
  const calls = mockSql.run.mock.calls
  return calls.length === 0 ? '' : String(calls[calls.length - 1]?.[1] ?? '')
}

/** 切到「自定义 SQL」模式（默认是「可视化关联」）。 */
async function toSqlMode(dialog: HTMLElement) {
  await userEvent.click(within(dialog).getByRole('tab', { name: '自定义 SQL' }))
}

/**
 * 当前的 SQL 正文。
 *
 * **每次都重新查询**：模式切换会重建编辑器 DOM（Monaco 的模型/撤销栈随组件卸载），
 * 握着旧节点断言会读到一个已经脱离文档的 textarea 的旧值。
 */
function sqlValue(dialog: HTMLElement): string {
  return (within(dialog).getByLabelText('SQL') as HTMLTextAreaElement).value
}

/** 把 SQL 正文改成给定文本（mock 编辑器就是个 textarea）。 */
async function typeSql(dialog: HTMLElement, sql: string) {
  const box = within(dialog).getByLabelText('SQL')
  fireEvent.change(box, { target: { value: sql } })
  await waitFor(() => expect(sqlValue(dialog)).toBe(sql))
}

/** 打开「选择数据源」下拉（浮层 portal 到 body，所以不在 dialog 里找）。 */
async function openSourcePicker(dialog: HTMLElement) {
  await userEvent.click(within(dialog).getByRole('button', { name: '选择数据源' }))
}

/** 在下拉里勾一个来源（点一下加、再点一下去；下拉保持打开，方便连加几个）。 */
async function pickSource(optionName: RegExp) {
  const list = await screen.findByRole('listbox', { name: '选择数据源' })
  await userEvent.click(within(list).getByRole('option', { name: optionName }))
}

/**
 * 配置 `child` 这张表和 `parentAlias`（主表）之间那条线：点**连线上那枚胶囊** → 按底部那枚
 * 「新增条件」（弹窗**不会**替用户填条件，用户："应该是允许有链接但条件未配情况啊"）→ 保存。
 *
 * 连线**是自动挂**的（用户："就自动连线，只是需要配置链接配置"），但**条件不自动补**；
 * 「新增条件」按两表同名列给个默认值（`addConditionRow`），所以点两下就成。
 */
async function attachTable(dialog: HTMLElement, child: string, parentAlias: string): Promise<void> {
  const pill = [...dialog.querySelectorAll('.cjoin__pill')].find(
    (el) => (el.getAttribute('aria-label') ?? '') === `配置 ${child} 的关联`,
  )
  await userEvent.click(pill as HTMLElement)

  // 弹窗这一页只有本表那一条线：行上读成「左连接 被连接的表名」，条件左边的列头是主表
  const box = await waitFor(() => {
    const el = document.querySelector('.flist') as HTMLElement | null
    expect(el).not.toBeNull()
    return el as HTMLElement
  })
  expect(box.querySelector('.flist__name')?.textContent).toBe(child)
  if (!box.querySelector('.cjoin__pop-cond')) {
    await userEvent.click(within(box).getByRole('button', { name: '新增条件' }))
  }
  // 条件那几行的列头：左 = 主表、右 = 本表（两份数据没有同名列时草稿是空的，那一行列头也不摆）
  const headers = [...box.querySelectorAll('.cjoin__pop-table')].map((el) => el.textContent)
  expect(headers).toEqual(headers.length === 0 ? [] : [parentAlias, child])
  await userEvent.click(within(box).getByRole('button', { name: '保存' }))
}

/**
 * 通过「选择数据源」下拉选两个来源，把第二个挂到第一个下面（名称在确认页填），
 * 再把两份来源**同名的那一列**勾掉。
 *
 * 为什么最后那一步是必须的：两张表都有「会员ID」，第二份同名、又没起名字 —— 这一列**不进产物**
 * （`buildSql` 不替用户编名字），界面会拦住「下一步」。真实用户在这里做的事就是二选一：给它
 * 起个名字，或者（更常见，因为它是关联键）把多余的那一份勾掉。
 */
async function fillConfig(dialog: HTMLElement) {
  await fillConfigRaw(dialog)
  await toggleFieldInCard(dialog, 1, '会员明细', '会员ID')
}

/** 只选来源 + 挂上关联：**不**碰同名列（专门看"同名还没起名字"那一屏的用它）。 */
async function fillConfigRaw(dialog: HTMLElement) {
  await openSourcePicker(dialog)
  await pickSource(/^订单明细$/)
  await pickSource(/^会员明细$/) // 默认加 d2 的最新 ready 版本 w1
  await attachTable(dialog, '会员明细', '订单明细')
}

/**
 * 配置页的预览**不再自动跑**（用户："不要自动预览了，配置好之后运行再有预览"）：
 * 要在配置页看到数据/字段，就点一次右上角的「运行预览」。
 */
async function showPreview(dialog: HTMLElement) {
  await userEvent.click(within(dialog).getByRole('button', { name: '运行预览' }))
  await waitFor(() => expect(mockSql.run).toHaveBeenCalled())
}

/** 点左列第 i 行**本身**（整行可点 = 只看这份数据的字段；行内的按钮不参与选中）。 */
async function clickSourceRow(dialog: HTMLElement, index: number) {
  // 左栏没了：现在是点**画布上第 i 张卡片**（整卡可点 = 只看这份数据的字段）
  const row = dialog.querySelectorAll('.cjoin__card')[index] as HTMLElement
  await userEvent.click(row)
}

/** 左列第 i 行显示的名字（= 别名，默认取数据集名）。 */
function aliasText(dialog: HTMLElement, index: number): string {
  // 别名现在写在卡片标题上
  return dialog.querySelectorAll('.cjoin__card-title')[index]?.textContent ?? ''
}

/**
 * 展开第 i 张卡的字段列表（`＋ N 个字段`）：卡里的字段清单**默认收着**，展开才有那些行。
 *
 * 已经展开就直接用（反复调用不会因为"按钮已经变成收起"而找不到）。
 */
async function expandFields(dialog: HTMLElement, index: number): Promise<HTMLElement> {
  const card = dialog.querySelectorAll('.jcanvas__node')[index] as HTMLElement
  if (!card.querySelector('.cjoin__cols')) {
    await userEvent.click(within(card).getByRole('button', { name: /个字段/ }))
  }
  return card
}

/**
 * 右列「输出字段」列出来的字段名。
 *
 * 这一列是**只读**的（C2）：勾选与改名都在卡片的字段列表上，所以这里读的是文字，不是输入框的值。
 */
function outputNames(dialog: HTMLElement): string[] {
  return Array.from(dialog.querySelectorAll('.ofields__name')).map((el) => el.textContent ?? '')
}

/**
 * 定义改过之后，右列「输出字段」应当先**回到空**：它读的是**实际跑过的那段 SQL** 的产物列
 * （用户："根据实际跑的 sql 再来预览字段吧，之前不就是这样的吗"、"怎么输出字段又显示在了实际
 * 跑 sql 之前"），改了定义上一份结果就作废了。再跑一次预览它才按新定义给结果。
 */
async function expectPanelCleared(dialog: HTMLElement) {
  await waitFor(() => expect(outputNames(dialog)).toEqual([]))
  expect(dialog.querySelector('.cwork__output')?.textContent).toContain('待运行预览')
}

/** 在卡片的字段列表里改一列在产物里的名字（点字段名 → 改 → 回车）。 */
async function renameFieldInCard(
  dialog: HTMLElement,
  index: number,
  alias: string,
  column: string,
  next: string,
) {
  const card = await expandFields(dialog, index)
  await userEvent.click(within(card).getByRole('button', { name: `字段名 ${alias}.${column}` }))
  const input = within(card).getByLabelText(`改字段名 ${alias}.${column}`)
  await userEvent.clear(input)
  await userEvent.type(input, `${next}{Enter}`)
}

/** 在卡片的字段列表里勾/去一列（它进不进产物）。 */
async function toggleFieldInCard(
  dialog: HTMLElement,
  index: number,
  alias: string,
  column: string,
) {
  const card = await expandFields(dialog, index)
  await userEvent.click(within(card).getByLabelText(`保留字段 ${alias}.${column}`))
}

/**
 * 用「新建字段」弹窗建一条**高级**（手写表达式）的字段，保存并收起来。
 *
 * B 之后建字段是两级的：列表里那枚 ＋ 建出一条**空的「计算」**并当场开编辑卡，
 * 参数（大类 / 名字 / 表达式）都在卡里填，`完成` 回到列表，`保存` 才写回画布。
 */
async function createDeriveField(dialog: HTMLElement, name: string, expression: string) {
  await userEvent.click(within(dialog).getByRole('button', { name: '新建字段' }))
  const fieldDlg = await screen.findByRole('dialog', { name: '新建字段' })
  await userEvent.click(within(fieldDlg).getByRole('button', { name: '新建字段' }))
  // 编辑卡是嵌套的模态，挂在 portal 里（不在列表弹窗的 DOM 里）
  const card = await screen.findByRole('dialog', { name: '编辑字段' })
  // 名字给的是自动编号（`未命名字段N`）：先清掉再打自己的名字
  await userEvent.clear(within(card).getByLabelText('字段名'))
  await userEvent.type(within(card).getByLabelText('字段名'), name)
  await userEvent.click(within(card).getByRole('button', { name: '字段设置' }))
  await userEvent.click(await screen.findByRole('option', { name: '高级（自定义SQL）' }))
  await userEvent.type(within(card).getByLabelText('表达式'), expression)
  await userEvent.click(within(card).getByRole('button', { name: '保存' }))
  await userEvent.click(within(fieldDlg).getByRole('button', { name: '保存' }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '新建字段' })).toBeNull())
}

/** 就地改来源别名：点名字 → 出现输入框 → 改 → 回车。 */
async function renameAlias(dialog: HTMLElement, label: string, next: string) {
  // A3 之后改名的入口在**卡片标题**上（左栏没了）；A1 起它的无障碍名带「卡片」前缀
  await userEvent.click(within(dialog).getByRole('button', { name: `改卡片表名 ${label}` }))
  const input = within(dialog).getByLabelText(`改卡片表名 ${label}`)
  await userEvent.clear(input)
  await userEvent.type(input, `${next}{Enter}`)
}

/** 在确认页填数据集名称。 */
async function typeName(dialog: HTMLElement, name = '订单 × 会员') {
  await userEvent.clear(within(dialog).getByLabelText('数据集名称'))
  await userEvent.type(within(dialog).getByLabelText('数据集名称'), name)
}

// 拆成多份测试后，每份都会复制这段 header；统一导出，避免"本文件没用到某个 helper"
// 被 no-unused-vars / TS6133 判成死代码（它们由同组其它测试文件使用）。
export {
  mockDataset,
  mockModel,
  mockSql,
  confirmImport,
  insertSpy,
  editorProps,
  datasets,
  previewOk,
  productNamesFromSql,
  previewForSql,
  renderWizard,
  lastPreviewSql,
  toSqlMode,
  sqlValue,
  typeSql,
  openSourcePicker,
  pickSource,
  attachTable,
  fillConfig,
  fillConfigRaw,
  showPreview,
  clickSourceRow,
  aliasText,
  expandFields,
  outputNames,
  expectPanelCleared,
  renameFieldInCard,
  toggleFieldInCard,
  createDeriveField,
  renameAlias,
  typeName,
}

beforeEach(() => {
  vi.clearAllMocks()
  // 预览按**跑的那段 SQL**回答（列名跟着 SELECT 清单走）：勾掉/改名之后第二步看到的
  // 才是真产物该有的样子（写死一份列名的话，这些判据全是假的）
  mockSql.run.mockImplementation((async (_ids: string[], sql: string) =>
    previewForSql(String(sql))) as never)
  mockDataset.listAll.mockResolvedValue(datasets)
  mockDataset.listVersions.mockImplementation(async (id: string) => versionsByDataset[id] ?? [])
  // 来源扫描（纯文本，不执行 SQL）：与生成的 SQL 对得上（站点/会员ID 来自订单明细、城市来自会员明细）
  mockModel.outputOrigins.mockResolvedValue([
    { name: '站点', origin: { alias: '订单明细', column: '站点' } },
    { name: '会员ID', origin: { alias: '订单明细', column: '会员ID' } },
    { name: '城市', origin: { alias: '会员明细', column: '城市' } },
  ] as never)
  // 字段清单：两份来源共享「会员ID」（可视化关联才能自动找出默认关联键，它也会**进产物**——
  // 关联键本来就是产物的一列）；会员明细还有自己的「城市」。
  mockDataset.listVersionFields.mockImplementation(
    async (id: string) =>
      (id === 'v1' || id === 'v2' ? ['站点', '会员ID'] : ['会员ID', '城市']).map((name, i) => ({
        id: `${id}-f${i}`,
        version_id: id,
        name,
        dtype: 'string',
        nullable: true,
        ordinal: i,
        visible: true,
      })) as never,
  )
})

describe('CompositeDatasetWizard · 配置步 · 来源与字段', () => {
  it('走的是和其它四个来源同一套三步外壳（配置 / 预览与字段 / 确认）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    expect(dialog.querySelector('.wizard__header')).not.toBeNull()
    expect(
      Array.from(dialog.querySelectorAll('.wizard__step-label')).map((el) => el.textContent),
    ).toEqual(['配置', '预览与字段', '确认'])
    expect(dialog.querySelector('.file-import-dialog__footer')).not.toBeNull()
  })

  it('页头那两枚按钮（新建筛选 / 新建字段）：没有数据源（或字段还没读出来）时点不了', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })

    // 一个来源都没选：按钮在，但禁用，而且 title 说清"差什么"（用户："没有数据集，他也不应该是可用的"）
    const filterBtn = within(dialog).getByRole('button', { name: '新建筛选' })
    const fieldBtn = within(dialog).getByRole('button', { name: '新建字段' })
    expect(filterBtn).toBeDisabled()
    expect(fieldBtn).toBeDisabled()
    expect(filterBtn.getAttribute('title')).toContain('先选数据源')
    // 点一下不该冒出弹窗（禁用的按钮不做事）
    await userEvent.click(filterBtn)
    expect(screen.queryByRole('dialog', { name: '筛选' })).toBeNull()

    // 选好两个来源（字段也就有了）→ 两枚按钮可用，数量角标还没有
    await fillConfig(dialog)
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: '新建筛选' })).toBeEnabled(),
    )
    expect(within(dialog).getByRole('button', { name: '新建字段' })).toBeEnabled()
    expect(filterBtn.querySelector('.cwork__act-count')).toBeNull()
  })

  it('切到自定义 SQL 再切回来：画布还是**自己拖过的那个布局**（不重置成默认）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await waitFor(() => expect(dialog.querySelectorAll('.jcanvas__node')).toHaveLength(2))

    const node = () => dialog.querySelectorAll('.jcanvas__node')[1] as HTMLElement
    const pos = () => `${node().style.left}|${node().style.top}`
    const before = pos()

    // 像用户那样拖这张卡（按下 → 移动 → 松手）。
    // 注意用 `MouseEvent` 手发：jsdom 里没有 `PointerEvent`，`fireEvent.pointerDown` 造出来的事件
    // `button` 是 undefined，而画布的拖动会先判 `button !== 0` 直接返回（实测踩到）。
    const canvas = dialog.querySelector('.jcanvas') as HTMLElement
    const down = (x: number, y: number) =>
      fireEvent(
        node().querySelector('.cjoin__card') as HTMLElement,
        new MouseEvent('pointerdown', { clientX: x, clientY: y, bubbles: true }),
      )
    const move = (x: number, y: number) =>
      fireEvent(canvas, new MouseEvent('pointermove', { clientX: x, clientY: y, bubbles: true }))
    down(400, 200)
    move(470, 260)
    fireEvent(canvas, new MouseEvent('pointerup', { bubbles: true }))
    await waitFor(() => expect(pos()).not.toBe(before))
    const dragged = pos()

    // 再缩放一下（点右上角「放大」）：**缩放与平移也是"他的布局"**
    // 用户："缩放，位置这些，也都keep…切回来还是默认自适应"
    const zoom = () => (dialog.querySelector('.jcanvas__layer') as HTMLElement).style.zoom
    const pan = () => (dialog.querySelector('.jcanvas__pan') as HTMLElement).style.transform
    await userEvent.click(within(dialog).getByRole('button', { name: '放大' }))
    await waitFor(() => expect(Number(zoom())).toBeGreaterThan(1))
    const zoomed = zoom()
    const panned = pan()

    // 切走再切回来（画布那一支会卸载重挂）：位置、缩放、平移必须都还在
    // 用户："然后我切换自定义 sql 回来，怎么就不是我之前自己拖动的布局了，变成重置的默认布局了？"
    await toSqlMode(dialog)
    expect(dialog.querySelector('.jcanvas__node')).toBeNull()
    await userEvent.click(within(dialog).getByRole('tab', { name: '可视化关联' }))
    await waitFor(() => expect(dialog.querySelectorAll('.jcanvas__node')).toHaveLength(2))
    await waitFor(() => expect(zoom()).toBe(zoomed))
    expect(pos()).toBe(dragged)
    expect(pan()).toBe(panned)
  })

  it('点这两枚按钮开出对应的列表弹窗；列表里建的东西会记在角标上', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: '新建筛选' })).toBeEnabled(),
    )

    // 页头那两枚按钮**先拿住引用**：弹窗里也有一枚「新建字段」的 ＋（同一个名字是故意的，
    // 所以这里不能靠 `within(dialog).getByRole('button', …)` 再查一次）
    const filterBtn = within(dialog).getByRole('button', { name: '新建筛选' })
    const fieldBtn = within(dialog).getByRole('button', { name: '新建字段' })
    const badge = (btn: HTMLElement) => btn.querySelector('.cwork__act-count')?.textContent ?? null

    // 筛选弹窗：空态 → 建一条（**是空的**，角标不会动）→ 填完保存 → 角标出现「1」
    await userEvent.click(filterBtn)
    const filterDlg = await screen.findByRole('dialog', { name: '筛选' })
    expect(within(filterDlg).getByText('暂无筛选条件')).toBeInTheDocument()
    await userEvent.click(within(filterDlg).getByRole('button', { name: '新建筛选' }))
    // "保存才是真正的保存"：没保存之前角标还是空的，而且这条没填完保存会被拦下
    expect(badge(filterBtn)).toBeNull()
    await userEvent.click(within(filterDlg).getByRole('button', { name: '保存' }))
    expect(badge(filterBtn)).toBeNull()
    expect(within(filterDlg).getByText(/没填完/)).toBeInTheDocument()
    // 填上字段与值再保存
    await userEvent.click(within(filterDlg).getByRole('button', { name: '筛选字段' }))
    const fieldOpts = await screen.findByRole('listbox', { name: '筛选字段' })
    await userEvent.click(within(fieldOpts).getAllByRole('option')[0])
    await userEvent.type(within(filterDlg).getByLabelText('筛选值'), '上海')
    await userEvent.click(within(filterDlg).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(badge(filterBtn)).toBe('1'))
    // 保存之后弹窗自己关掉
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '筛选' })).toBeNull())

    // 新建字段弹窗：底部那枚 ＋（icon only）→ 建一条空的「计算」→ 编辑卡里填名字与表达式 → 保存 → 角标「1」
    await userEvent.click(fieldBtn)
    const fieldDlg = await screen.findByRole('dialog', { name: '新建字段' })
    expect(within(fieldDlg).getByText('暂无新建字段')).toBeInTheDocument()
    const plus = within(fieldDlg).getByRole('button', { name: '新建字段' })
    expect(plus.textContent).toBe('')
    await userEvent.click(plus)
    expect(badge(fieldBtn)).toBeNull()
    // 不给默认值：名字空着，编辑卡当场开着等你填
    // 编辑卡是嵌套的模态，挂在 portal 里（不在列表弹窗的 DOM 里）
    const card = await screen.findByRole('dialog', { name: '编辑字段' })
    await userEvent.clear(within(card).getByLabelText('字段名'))
    await userEvent.type(within(card).getByLabelText('字段名'), '两倍gmv')
    await userEvent.click(within(card).getByRole('button', { name: '字段设置' }))
    await userEvent.click(await screen.findByRole('option', { name: '高级（自定义SQL）' }))
    await userEvent.type(within(card).getByLabelText('表达式'), 'a."gmv" * 2')
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))
    await userEvent.click(within(fieldDlg).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(badge(fieldBtn)).toBe('1'))
    // 关闭（✕）不写回：再打开时还是保存过的那一条，不是"这次新建没保存的内容"
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '新建字段' })).toBeNull())
  })

  it('按钮的悬浮说明就是这几个名字（左上角：添加数据源 / 新建筛选 / 新建字段 / 去重；页头：查看 SQL / 运行预览）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)

    // 画布**左上角**那组：添加数据源 + 新建筛选 + 新建字段 + 去重
    // （用户："三个功能按钮放在左上角"，去重是后来加在这一组**最后**的一枚）
    const cornerTitles = [
      ...dialog.querySelectorAll('.jcanvas__corner .btn, .jcanvas__corner .iconbtn'),
    ].map((b) => b.getAttribute('title') ?? '')
    expect(cornerTitles).toHaveLength(4)
    expect(cornerTitles[0]).toContain('选择数据源')
    const cornerNames = ['新建筛选', '新建字段']
    cornerNames.forEach((name, i) => {
      expect(cornerTitles[i + 1] === name || cornerTitles[i + 1].startsWith(`${name}：`)).toBe(true)
    })
    expect(cornerTitles[3]).toContain('去重')

    // 中间那格页头：查看 SQL / 运行预览（那两个搬去左上角之后只剩下这两枚）
    const headTitles = () =>
      [...dialog.querySelectorAll('.cwork__midhead .btn--icon, .cwork__mid .phead .btn--icon')].map(
        (b) => b.getAttribute('title') ?? '',
      )
    const visual = headTitles()
    expect(visual).toHaveLength(2)
    // 用户点名过这几个名字；不可点的时候允许在后面接一句原因（`名称：原因`）——禁用的按钮只有 title 能解释自己。
    const names = ['查看 SQL', '运行预览']
    names.forEach((name, i) => {
      expect(visual[i] === name || visual[i].startsWith(`${name}：`)).toBe(true)
    })

    // 自定义 SQL 那一档：格式化 / 运行预览
    await toSqlMode(dialog)
    const sql = headTitles()
    expect(sql).toHaveLength(2)
    ;['格式化', '运行预览'].forEach((name, i) => {
      expect(sql[i] === name || sql[i].startsWith(`${name}：`)).toBe(true)
    })
  })

  it('这两枚按钮只在可视化那一档（手写 SQL 的筛选/派生就写在 SQL 正文里）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await toSqlMode(dialog)
    expect(within(dialog).queryByRole('button', { name: '新建筛选' })).toBeNull()
    expect(within(dialog).queryByRole('button', { name: '新建字段' })).toBeNull()
    // SQL 那一档的动作照旧
    expect(within(dialog).getByRole('button', { name: '格式化' })).toBeInTheDocument()
  })

  it('数据源下拉按数据集去重（不再一个版本一行），点一下加的是最新版本', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })

    // 还没选：面板给一句明确的引导，而不是空白
    expect(dialog.querySelector('.empty-hint')?.textContent).toContain('还没有数据源')

    await openSourcePicker(dialog)
    const list = await screen.findByRole('listbox', { name: '选择数据源' })
    // 订单明细有 v1/v2 两个 ready 版本，但**只占一行**（用户："展示每个版本是不是太冗余了"）；
    // creating 的版本照旧不出现
    expect(
      Array.from(list.querySelectorAll('[role="option"]')).map((el) =>
        el.getAttribute('aria-label'),
      ),
    ).toEqual(['订单明细', '会员明细'])
    // 搜索框固定在浮层顶上（滚动的是下面的列表）
    expect(list.parentElement?.querySelector('.sel__search')).not.toBeNull()

    // 点一下加进来 → 打勾；再点一下 = 去掉
    await userEvent.click(within(list).getByRole('option', { name: '订单明细' }))
    await waitFor(() =>
      expect(
        within(list).getByRole('option', { name: '订单明细' }).getAttribute('aria-selected'),
      ).toBe('true'),
    )
    expect(
      within(list).getByRole('option', { name: '订单明细' }).querySelector('svg'),
    ).not.toBeNull()
    // 默认加的是**最新版本**（d1 的 latest_version_id = v2），版本在来源行的 badge 里换
    await userEvent.click(within(dialog).getByRole('button', { name: '选择数据源' }))
    await waitFor(() =>
      expect(dialog.querySelectorAll('.cjoin__card-title')[0]?.textContent).toBe('订单明细'),
    )
    expect(within(dialog).getByRole('button', { name: /卡片版本 订单明细/ }).textContent).toContain(
      'v2',
    )

    await openSourcePicker(dialog)
    const again = await screen.findByRole('listbox', { name: '选择数据源' })
    await userEvent.click(within(again).getByRole('option', { name: '订单明细' }))
    await waitFor(() => expect(dialog.querySelector('.jcanvas__node')).toBeNull())
  })

  it('版本 badge 就是换版本的地方：原地换成这份数据集的另一个版本', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await showPreview(dialog)
    await waitFor(() => expect(lastPreviewSql()).toContain('"订单明细"'))

    // 订单明细默认进来是 v2 → 在 badge 里换成 v1
    await userEvent.click(within(dialog).getByRole('button', { name: /卡片版本 订单明细 v2/ }))
    const options = await screen.findByRole('listbox', { name: /卡片版本 订单明细/ })
    await userEvent.click(within(options).getByRole('option', { name: 'v1' }))

    // 顺序没变（SQL 表名由顺序决定），版本确实换了
    expect(
      Array.from(dialog.querySelectorAll('.cjoin__card-title')).map((el) => el.textContent),
    ).toEqual(['订单明细', '会员明细'])
    await waitFor(() =>
      expect(
        within(dialog).getByRole('button', { name: /卡片版本 订单明细/ }).textContent,
      ).toContain('v1'),
    )
  })

  it('移除来源 = 这次选择结束：改名与关联一起清掉，重新选中是干净的', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)

    await renameAlias(dialog, '订单明细 v2', 'orders')
    await waitFor(() => expect(aliasText(dialog, 0)).toBe('orders'))
    await userEvent.click(
      within(dialog).getByRole('button', {
        name: '移除来源 订单明细 v2',
      }),
    )
    await waitFor(() => expect(dialog.querySelectorAll('.jcanvas__node')).toHaveLength(1))

    // 重新选中同一份数据：名字回到默认（数据集名），上一次的改名不该留着
    await openSourcePicker(dialog)
    await pickSource(/^订单明细$/)
    await waitFor(() =>
      expect(
        // 顺序 = 点选顺序（也就是定义里存的顺序、SQL 表别名顺序）：重选的那份排到最后，
        // 重要的是名字回到了默认
        Array.from(dialog.querySelectorAll('.cjoin__card-title')).map((el) => el.textContent),
      ).toEqual(['会员明细', '订单明细']),
    )
    expect(aliasText(dialog, 1)).toBe('订单明细') // 不是上次改的 orders

    // 连线**是自动挂**的：重新选中之后它照样有一条线（条件按同名列给一份），
    // 只是主表换成了剩下的那一张
    await waitFor(() => expect(dialog.querySelectorAll('.jcanvas__node')).toHaveLength(2))
    expect(dialog.querySelectorAll('.jcanvas__edges path')).toHaveLength(1)
    await attachTable(dialog, '订单明细', '会员明细')
    await waitFor(() =>
      expect(
        Array.from(dialog.querySelectorAll('.cjoin__key-name')).map((el) => el.textContent),
      ).toEqual(['会员ID', '会员ID']),
    )
    await showPreview(dialog)
    await waitFor(() => expect(lastPreviewSql()).toContain('FROM "会员明细"'))
    expect(lastPreviewSql()).not.toContain('orders')
  })

  it('设为主表：改点画布上的徽章，行序不动，画布基准与 SQL 第一个表跟着换', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)

    const rowNames = () =>
      Array.from(dialog.querySelectorAll('.cjoin__card-title')).map((el) => el.textContent)
    /** 主表那枚徽章（画布上永远只有一枚）：改主表之后是它变、别的都不动。 */
    const primaryBadge = () =>
      dialog.querySelector('.cjoin__card-badge--primary')?.textContent ?? ''
    const hub = () => (dialog.querySelectorAll('.jcanvas__node')[0] as HTMLElement).textContent
    // 用户："通过卡片的徽章去选主表"——左列那枚星标已经拿掉（同一个动作不留两个入口）
    // 左栏（含那枚主表星标）已经整块删掉；主表标记现在只在卡片徽章上
    expect(dialog.querySelector('.csrc')).toBeNull()
    expect(primaryBadge()).toBe('主表 a')
    expect(hub()).toContain('主表')

    // 把第二份设为主表：点它那张卡片上的徽章 → 先确认（会失去已配的关联）
    await userEvent.click(within(dialog).getByRole('button', { name: '设为主表 会员明细 v1' }))
    await userEvent.click(
      within(await screen.findByRole('dialog', { name: '切换主表' })).getByRole('button', {
        name: '切换',
      }),
    )
    await waitFor(() => expect(primaryBadge()).toBe('主表 a'))
    // 用户："排序不用动了，不要做成点击主表就跑上面去" —— 左列行序一个都没动
    // 画布上主表在左是**画法**（它就是关联的锚），所以这里比"两份都在"而不是顺序；
    // 真正不能变的是 SQL 里的表别名顺序（下一步那条 FROM 断言）
    expect([...rowNames()].sort()).toEqual(['会员明细', '订单明细'].sort())
    expect(dialog.querySelectorAll('.cjoin__card-badge--primary')).toHaveLength(1)
    // 画布上的基准节点换了（主表在左、带主表标记），但它在左列还是第二行
    await waitFor(() => expect(hub()).toContain('会员明细'))
    expect(hub()).toContain('主表')
    // 换主表之后原来的主表就"没接上"了（新的根是 会员明细）：接一下再跑
    await attachTable(dialog, '订单明细', '会员明细')
    // 生成的 SQL 里第一个表也换了（别名 a = 主表）
    await showPreview(dialog)
    await waitFor(() => expect(lastPreviewSql()).toContain('FROM "会员明细" a'))

    // 已经是主表的那枚徽章**不是按钮**（再点没有意义，也不该有副作用）
    const primary = dialog.querySelector('.cjoin__card-badge--primary') as HTMLElement
    expect(primary.tagName).toBe('SPAN')
    expect(dialog.querySelectorAll('.cjoin__card-badge--primary')).toHaveLength(1)
    // 画布上主表在左是**画法**（它就是关联的锚），所以这里比"两份都在"而不是顺序；
    // 真正不能变的是 SQL 里的表别名顺序（下一步那条 FROM 断言）
    expect([...rowNames()].sort()).toEqual(['会员明细', '订单明细'].sort())
  })

  it('左列改表名后：画布同步、关联条件跟着改名（不丢关联，也不用重选）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)

    // 改名前：卡片标题 = 表名，胶囊上有连接类型，卡片上列着关联键
    expect(
      Array.from(dialog.querySelectorAll('.cjoin__card-title')).map((el) => el.textContent),
    ).toEqual(['订单明细', '会员明细'])
    expect(dialog.querySelector('.cjoin__pill')?.textContent).toContain('左连接')
    expect(
      Array.from(dialog.querySelectorAll('.cjoin__key-name')).map((el) => el.textContent),
    ).toEqual(['会员ID', '会员ID'])

    await renameAlias(dialog, '订单明细 v2', 'orders')

    // 1) 可视化这一页跟着改（画布卡片标题就是左列那个名字）
    await waitFor(() =>
      expect(
        Array.from(dialog.querySelectorAll('.cjoin__card-title')).map((el) => el.textContent),
      ).toEqual(['orders', '会员明细']),
    )
    // 2) 关联条件里的表名一起改 → 胶囊还在（没退回"设关联"）、键还在
    expect(dialog.querySelector('.cjoin__pill')?.textContent).toContain('左连接')
    expect(
      Array.from(dialog.querySelectorAll('.cjoin__key-name')).map((el) => el.textContent),
    ).toEqual(['会员ID', '会员ID'])
    // 3) 生成的 SQL 用新表名、条件也是新表名（不是一句跑不通的旧名字）
    await showPreview(dialog)
    await waitFor(() => expect(lastPreviewSql()).toContain('FROM "orders"'))
    // 关联条件还在（表名换了、条件也跟着换，不是一句跑不通的 SQL）
    expect(lastPreviewSql()).toContain('JOIN "会员明细" b')
    expect(lastPreviewSql()).toContain('ON a."会员ID" = b."会员ID"')
  })

  it('选中的来源在面板里按顺序成组，别名（SQL 表名）显示在组头', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)

    await waitFor(() =>
      expect(
        Array.from(dialog.querySelectorAll('.cjoin__card-title')).map((el) => el.textContent),
      ).toEqual(['订单明细', '会员明细']),
    )
    // 名字就是别名（默认取数据集名）；版本是靠右的 badge，**它本身是换版本的下拉**
    expect(aliasText(dialog, 0)).toBe('订单明细')
    expect(aliasText(dialog, 1)).toBe('会员明细')
    // 卡片元信息行上的版本下拉：只有 d1 有两个 ready 版本（d2 只有一个，不摆下拉）
    expect(
      Array.from(dialog.querySelectorAll('.cjoin__card-verpick .sel__value')).map(
        (el) => el.textContent,
      ),
    ).toEqual(['v2'])
  })

  it('点画布上的卡片 = 选中：外面一圈蓝描边、单选，右列输出字段跟着它过滤', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await showPreview(dialog)

    const names = () => outputNames(dialog)
    const card = (alias: string) =>
      [...dialog.querySelectorAll('.jcanvas__node')]
        .find((el) => el.querySelector('.cjoin__card-title')?.textContent === alias)
        ?.querySelector('.cjoin__card') as HTMLElement
    const selected = () =>
      Array.from(dialog.querySelectorAll('.cjoin__card--sel .cjoin__card-title')).map(
        (el) => el.textContent,
      )
    await waitFor(() => expect(names()).toEqual(['站点', '会员ID', '城市']))

    // 用户："点击卡片，选中，选中之后外面有一个蓝色的框，单选，就是一次只能选中一个"
    await userEvent.click(card('订单明细'))
    await waitFor(() => expect(selected()).toEqual(['订单明细']))
    await waitFor(() => expect(names()).toEqual(['站点', '会员ID']))

    // 单选：点另一张，蓝框换过去（不会两张一起选中）
    await userEvent.click(card('会员明细'))
    await waitFor(() => expect(selected()).toEqual(['会员明细']))
    await waitFor(() => expect(names()).toEqual(['城市']))

    // 卡片头是拖动把手：点它不会弹关联弹窗（入口是卡片上那枚链接图标）
    await userEvent.click(
      (dialog.querySelector('.cjoin__card--sel .cjoin__card-head') as HTMLElement) ?? dialog,
    )
    expect(screen.queryByRole('dialog', { name: /^关联 / })).toBeNull()

    // 用户："我希望点击画布空白处，能够取消选择" → 蓝框没了，右列回到全部字段
    await userEvent.click(dialog.querySelector('.jcanvas') as HTMLElement)
    await waitFor(() => expect(selected()).toEqual([]))
    await waitFor(() => expect(names()).toEqual(['站点', '会员ID', '城市']))
  })

  it('跑过预览、但选中的那张表一个字段都没进产物：写「无字段」，不是「待运行预览」', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await showPreview(dialog)

    // 会员明细那张表的列全不保留 → 产物里没有一条来自它
    const card = await expandFields(dialog, 1)
    // 一列一列地关（起手式里已经有几列是关着的，所以不看"全选"那枚当下的状态）
    const ticks = () =>
      [
        ...card.querySelectorAll('.cjoin__col-tick:not(.cjoin__col-tick--all):not(:disabled)'),
      ] as HTMLInputElement[]
    for (const t of ticks()) if (t.checked) await userEvent.click(t)
    expect(ticks().every((t) => !t.checked)).toBe(true)
    await showPreview(dialog)
    await waitFor(() => expect(outputNames(dialog)).toEqual(['站点', '会员ID']))

    // 选中它（只看「会员明细」）→ 过滤之后一条都没有
    await userEvent.click(card.querySelector('.cjoin__card') as HTMLElement)
    await waitFor(() => expect(outputNames(dialog)).toEqual([]))
    expect(dialog.querySelector('.cof__filter')?.textContent).toContain('会员明细')
    // 用户："已经有运行结果的……你是不是应该显示无字段，而不是待运行预览嘞"
    // ——预览就在下面摆着，"待运行预览"是假话
    const empty = dialog.querySelector('.cof .empty-hint') as HTMLElement
    expect(empty.textContent).toBe('无字段')

    // 取消过滤 → 又有字段了（这一格不是常驻的）
    await userEvent.click(within(dialog).getByRole('button', { name: /只看「会员明细」/ }))
    await waitFor(() => expect(outputNames(dialog)).toEqual(['站点', '会员ID']))
    expect(dialog.querySelector('.cof .empty-hint')).toBeNull()
  })
})
