import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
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

describe('CompositeDatasetWizard · 配置步 · 预览与主表', () => {
  it('左列只有数据源；点一行（行本身）= 右列只显示这份数据的字段（再点取消）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await showPreview(dialog)

    // 左列只有来源，没有字段清单
    expect(dialog.querySelectorAll('.jcanvas__node')).toHaveLength(2)

    // 右列默认是全部输出字段（产物三列：站点/会员ID 来自订单明细、城市来自会员明细）
    const names = () => outputNames(dialog)
    await waitFor(() => expect(names()).toEqual(['站点', '会员ID', '城市']))
    // 来源列只显示数据集名（字段名在左边一列，不重复写 `别名.列`）；完整值在 title 里
    const originCell = dialog.querySelector('.ofields__origin') as HTMLElement
    expect(originCell.textContent).toBe('订单明细')
    expect(originCell.getAttribute('title')).toBe('订单明细.站点')

    // 点这一行（不是某个按钮）→ 只剩这份数据的字段（右列标题上出现过滤标签）
    await clickSourceRow(dialog, 0)
    await waitFor(() => expect(names()).toEqual(['站点', '会员ID']))
    expect(dialog.querySelector('.cof__filter')?.textContent).toContain('订单明细')

    // 换一份数据
    await clickSourceRow(dialog, 1)
    await waitFor(() => expect(names()).toEqual(['城市']))

    // 点标签取消过滤 → 回到全部
    await userEvent.click(within(dialog).getByRole('button', { name: /只看「会员明细」/ }))
    await waitFor(() => expect(names()).toEqual(['站点', '会员ID', '城市']))
  })

  it('卡片字段列表接手「进不进产物」：勾掉一列 = 它不进那段 SQL，右列当场少一列', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await showPreview(dialog)
    const headers = () =>
      Array.from(dialog.querySelectorAll('.cwork__preview-table thead th')).map(
        (el) => el.textContent,
      )
    await waitFor(() => expect(headers()).toEqual(['站点', '会员ID', '城市']))

    // 卡片里的字段列表默认收着：点「＋ N 个字段」才展开
    const card = await expandFields(dialog, 0)
    const tick = within(card).getByLabelText('保留字段 订单明细.站点') as HTMLInputElement
    // 用户："新加进来的来源默认全选"
    expect(tick.checked).toBe(true)
    await userEvent.click(tick)
    expect(tick.checked).toBe(false)

    // 勾掉 = 这一列不进 SELECT：上一份预览结果作废（右列回到空、数据表收起），
    // 再跑一次预览 → 右列按**这段新 SQL 的实际产物**少一列
    await expectPanelCleared(dialog)
    expect(dialog.querySelector('.cwork__preview-table')).toBeNull()
    await showPreview(dialog)
    await waitFor(() => expect(outputNames(dialog)).toEqual(['会员ID', '城市']))

    // 生成的 SQL 里也没有这一列了（用户："选字段，本质上是 sql 就选了其中的某个字段"）
    await userEvent.click(within(dialog).getByRole('button', { name: '查看 SQL' }))
    const sqlText =
      (await screen.findByRole('dialog', { name: '配置生成的 SQL' })).textContent ?? ''
    expect(sqlText).not.toContain('a."站点"')
    expect(sqlText).toContain('a."会员ID"')
    await userEvent.click(
      within(document.querySelector('.sqlpeek') as HTMLElement).getByRole('button', {
        name: '关闭',
      }),
    )

    // 重跑预览：数据表按新定义少一列；走完流程也不再提交"投影"（列清单已经在 SQL 里）
    await showPreview(dialog)
    await waitFor(() => expect(headers()).toEqual(['会员ID', '城市']))
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await typeName(dialog)
    await confirmImport(dialog)
    await waitFor(() => expect(mockModel.createComposite).toHaveBeenCalledTimes(1))
    expect(mockModel.createComposite.mock.calls[0][0].output).toBeNull()
  })

  it('勾掉再勾回来：改过的名字还在（勾选与改名是两件事）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await showPreview(dialog)

    await renameFieldInCard(dialog, 0, '订单明细', '站点', '站点名')
    await showPreview(dialog)
    await waitFor(() => expect(outputNames(dialog)).toEqual(['站点名', '会员ID', '城市']))

    // 勾掉：它不进产物了（重跑预览后右列不再列它），但**名字没被抹掉**
    await toggleFieldInCard(dialog, 0, '订单明细', '站点')
    await expectPanelCleared(dialog)
    const card = await expandFields(dialog, 0)
    expect(within(card).getByRole('button', { name: '字段名 订单明细.站点' }).textContent).toBe(
      '站点名',
    )

    // 勾回来：还是那个名字（不是被重置成原名），生成的 SQL 里也还是 `AS`
    await toggleFieldInCard(dialog, 0, '订单明细', '站点')
    await showPreview(dialog)
    await waitFor(() => expect(outputNames(dialog)).toEqual(['站点名', '会员ID', '城市']))
    await userEvent.click(within(dialog).getByRole('button', { name: '查看 SQL' }))
    expect(document.querySelector('.sqlpeek__body')?.textContent).toContain('a."站点" AS "站点名"')
  })

  it('卡片字段列表的表头那枚：一键全不选（勾只落在这一屏看得见的行上）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await showPreview(dialog)

    const card = await expandFields(dialog, 0)
    // 只数**勾得动**的那几枚（表头 1 枚 + 这张卡的两列：站点、会员ID）
    const ticks = () =>
      Array.from(card.querySelectorAll('.cjoin__col-tick:not(:disabled)')) as HTMLInputElement[]
    expect(ticks().length).toBe(3)
    expect(ticks().every((b) => b.checked)).toBe(true)
    await userEvent.click(within(card).getByLabelText('全部不保留 订单明细'))
    expect(ticks().every((b) => !b.checked)).toBe(true)
    // 这一屏的列都去掉了，但产物还有另一张表的「城市」→ 不算"一列都不留"
    await expectPanelCleared(dialog)
    expect(within(dialog).getByRole('button', { name: '下一步' })).toBeEnabled()
    await showPreview(dialog)
    await waitFor(() => expect(outputNames(dialog)).toEqual(['城市']))

    // 把最后这一列也去掉 → 一列都不留：当场说清（产物不能没有列），也不给往下走
    const other = await expandFields(dialog, 1)
    await userEvent.click(within(other).getByLabelText('保留字段 会员明细.城市'))
    expect(await within(dialog).findByText('至少要保留一个输出字段')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: '下一步' })).toBeDisabled()

    // 再点一下 = 全选回来
    await userEvent.click(within(card).getByLabelText('全部保留 订单明细'))
    expect(ticks().every((b) => b.checked)).toBe(true)
    expect(within(dialog).getByRole('button', { name: '下一步' })).toBeEnabled()
  })

  it('卡片里点字段名就地改：改的是**产物里的名字**（预览表与提交的投影都跟着）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await showPreview(dialog)

    const card = await expandFields(dialog, 0)
    await userEvent.click(within(card).getByRole('button', { name: '字段名 订单明细.站点' }))
    const input = within(card).getByLabelText('改字段名 订单明细.站点')
    await userEvent.clear(input)
    await userEvent.type(input, '站点名称{Enter}')

    // 改了定义 → 右列先回到空；跑一次预览，右列按新 SQL 的产物给新名字
    await expectPanelCleared(dialog)
    await showPreview(dialog)
    await waitFor(() => expect(outputNames(dialog)).toEqual(['站点名称', '会员ID', '城市']))
    // 用户："改名的字段都应该是 as" —— 它就写在**这段 SQL 自己**里
    await userEvent.click(within(dialog).getByRole('button', { name: '查看 SQL' }))
    expect(document.querySelector('.sqlpeek__body')?.textContent).toContain(
      'a."站点" AS "站点名称"',
    )
    await userEvent.click(
      within(document.querySelector('.sqlpeek') as HTMLElement).getByRole('button', {
        name: '关闭',
      }),
    )

    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await typeName(dialog)
    await confirmImport(dialog)
    await waitFor(() => expect(mockModel.createComposite).toHaveBeenCalledTimes(1))
    // 落库的定义里，列名已经是 SQL 自己的事（不再另发一份投影去改名/去列）
    expect(mockModel.createComposite.mock.calls[0][0].output).toBeNull()
    expect(mockModel.createComposite.mock.calls[0][0].sql).toContain('a."站点" AS "站点名称"')
  })

  it('与前面的表同名的列：那一行标红、没进产物（起个名字或勾掉都能了结）', async () => {
    // 两张表都有「站点」：后面那张同名、又没起名字 → 它**不进产物**，界面拦住「下一步」
    mockDataset.listVersionFields.mockImplementation(
      async (id: string) =>
        (id === 'v1' || id === 'v2' ? ['站点', '订单ID'] : ['站点', '城市']).map((name, i) => ({
          id: `${id}-f${i}`,
          version_id: id,
          name,
          dtype: 'string',
          nullable: true,
          ordinal: i,
          visible: true,
        })) as never,
    )
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfigRaw(dialog)

    const dup = within(await expandFields(dialog, 1)).getByLabelText(
      '保留字段 会员明细.站点',
    ) as HTMLInputElement
    // 勾还在（用户是勾着它的），但这一列没进产物：钩子的说明写的就是这件事
    expect(dup.checked).toBe(true)
    expect(dup.getAttribute('title')).toBe('与「站点」同名，没进产物')
    // 那一行标红 + 说清是跟谁撞了
    expect(dialog.querySelectorAll('.cjoin__col--conflict')).toHaveLength(1)
    // 这句**不在右列重复**（用户："右侧的这个提醒不要了，提醒已经够了"）：
    // 事实在卡片那一行的悬浮说明、画布左上角那枚警告牌、以及禁用按钮的 title 上
    expect(within(dialog).queryByText(/重复/)).toBeNull()
    const alert = dialog.querySelector('.jcanvas__alert') as HTMLElement
    fireEvent.click(alert)
    const facts = document.querySelector('.jcanvas__alert-tip') as HTMLElement
    expect(facts.textContent).toContain('1 个字段同名没进产物')
    expect(facts.textContent).toContain('站点')
    expect(within(dialog).getByRole('button', { name: '下一步' })).toBeDisabled()
    expect(within(dialog).getByRole('button', { name: '下一步' }).getAttribute('title')).toContain(
      '没进产物',
    )

    // 起个名字 → 两列都进产物，也不拦了
    await userEvent.click(within(dialog).getByRole('button', { name: '字段名 会员明细.站点' }))
    const input = within(dialog).getByLabelText('改字段名 会员明细.站点')
    await userEvent.clear(input)
    await userEvent.type(input, '会员站点{Enter}')
    await waitFor(() => expect(dialog.querySelectorAll('.cjoin__col--conflict')).toHaveLength(0))
    expect(within(dialog).getByRole('button', { name: '下一步' })).toBeEnabled()
  })

  it('画布左上角那一组的最后一枚是去重开关：点一下 = 这段 SQL 加个 DISTINCT', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)

    // 位置：左上角那一组的**最后一枚**（在 添加数据源 / 新建筛选 / 新建字段 之后）
    const group = dialog.querySelector('.jcanvas__corner') as HTMLElement
    const labels = [...group.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))
    expect(labels.slice(-2)).toEqual(['新建字段', '去重'])
    expect(group.querySelectorAll('button')).toHaveLength(4)
    const btn = within(dialog).getByRole('button', { name: '去重' })
    expect(btn.getAttribute('aria-pressed')).toBe('false')

    await userEvent.click(btn)
    expect(btn.getAttribute('aria-pressed')).toBe('true')
    await userEvent.click(within(dialog).getByRole('button', { name: '查看 SQL' }))
    expect(document.querySelector('.sqlpeek__body')?.textContent).toContain('SELECT DISTINCT')
    await userEvent.click(
      within(document.querySelector('.sqlpeek') as HTMLElement).getByRole('button', {
        name: '关闭',
      }),
    )

    // 再点一下关掉：SQL 回到不加 DISTINCT 的样子
    await userEvent.click(btn)
    expect(btn.getAttribute('aria-pressed')).toBe('false')
    await userEvent.click(within(dialog).getByRole('button', { name: '查看 SQL' }))
    const sql = document.querySelector('.sqlpeek__body')?.textContent ?? ''
    expect(sql).not.toContain('DISTINCT')
    expect(sql).toContain('SELECT')
  })

  it('一个来源就能往下走（关联是可选的）；一个都不选才拦（名称在确认页填，不在这里卡）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    const next = within(dialog).getByRole('button', { name: '下一步' })

    expect(next).toBeDisabled() // 什么都没选
    await openSourcePicker(dialog)
    await pickSource(/^订单明细$/)
    // 用户："其实一个数据集，也应该能预览，不一定非要链接"
    await waitFor(() => expect(next).toBeEnabled())
    // 画布上**当场**就有这张卡片（不必等第二个来源）
    await waitFor(() => expect(dialog.querySelectorAll('.jcanvas__node')).toHaveLength(1))
    expect(dialog.querySelector('.jcanvas__edges path')).toBeNull()

    // 再加一个来源 → 两张卡片 + 一条连线
    await pickSource(/^会员明细$/)
    await waitFor(() => expect(dialog.querySelectorAll('.jcanvas__node')).toHaveLength(2))
    // 配置页不再有名称输入框（它跟另外四个来源一样在确认页）
    expect(within(dialog).queryByLabelText('数据集名称')).toBeNull()
  })

  it('一个来源也能预览：SQL 只有一条 FROM，不带任何 JOIN', async () => {
    mockSql.run.mockResolvedValue(previewOk as never)
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await openSourcePicker(dialog)
    await pickSource(/^订单明细$/)
    await showPreview(dialog)

    const last = mockSql.run.mock.calls[mockSql.run.mock.calls.length - 1]!
    expect(last[0]).toEqual(['v2'])
    expect(last[1]).toContain('FROM "订单明细" a')
    expect(last[1]).not.toContain('JOIN')
    // 预览出结果 → 能进下一步
    expect(within(dialog).getByRole('button', { name: '下一步' })).toBeEnabled()
  })

  it('点名字就地改别名（改完名字就是 SQL 里的表名）；点行本身才是"只看它的字段"', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)

    // 名字这格是"点一下改"的按钮，不是常驻输入框；数据集真实名称放进悬浮提示
    const nameBtn = within(dialog).getByRole('button', { name: '改卡片表名 订单明细 v2' })
    expect(nameBtn.textContent).toBe('订单明细')
    expect(nameBtn.getAttribute('title')).toContain('数据来源：订单明细')
    expect(dialog.querySelectorAll('.csrc__alias')).toHaveLength(0) // 平时不摆输入框

    await userEvent.click(nameBtn)
    const input = within(dialog).getByLabelText('改卡片表名 订单明细 v2')
    expect(input).toBeInTheDocument()
    await userEvent.clear(input)
    await userEvent.type(input, 'orders{Enter}')
    await waitFor(() => expect(aliasText(dialog, 0)).toBe('orders'))
    // 退回到"显示"状态（输入框收起）
    expect(dialog.querySelectorAll('.csrc__alias')).toHaveLength(0)

    // 改成名字（点名字）不该顺手把这一行选中——只有点"行本身"才算
    expect(dialog.querySelector('.cjoin__card--sel')).toBeNull()
    // 行内的控件也都不算：换版本的下拉、星标、✕ 点下去都不该选中这一行
    await userEvent.click(within(dialog).getByRole('button', { name: /卡片版本 订单明细/ }))
    expect(dialog.querySelector('.cjoin__card--sel')).toBeNull()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(within(dialog).getByRole('button', { name: '设为主表 会员明细 v1' }))
    expect(dialog.querySelector('.cjoin__card--sel')).toBeNull()

    await clickSourceRow(dialog, 0)
    expect(dialog.querySelector('.cjoin__card--sel')).not.toBeNull()
    // 再点一下取消
    await clickSourceRow(dialog, 0)
    expect(dialog.querySelector('.cjoin__card--sel')).toBeNull()
  })

  it('预览不自动跑：配置页先写着「待运行预览」，点「运行预览」才有结果', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)

    // 选完来源也没跑（用户："不要自动预览了，配置好之后运行再有预览"）
    expect(mockSql.run).not.toHaveBeenCalled()
    expect(dialog.querySelector('.cwork__preview-table')).toBeNull()
    expect(
      within(dialog.querySelector('.cwork__output') as HTMLElement).getByText('待运行预览'),
    ).toBeInTheDocument()

    await showPreview(dialog)
    await waitFor(() => expect(dialog.querySelector('.cwork__preview-table')).not.toBeNull())
  })

  it('删掉来源后旧预览立刻作废（不留一张照旧定义出的表）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await showPreview(dialog)
    await waitFor(() => expect(dialog.querySelector('.cwork__preview-table')).not.toBeNull())

    // 删成一个来源 → 生成不出 SQL → 预览必须跟着消失（用户实测："预览结果还会留着"）
    await userEvent.click(
      within(dialog).getByRole('button', {
        name: '移除来源 会员明细 v1',
      }),
    )
    await waitFor(() => expect(dialog.querySelector('.cwork__preview-table')).toBeNull())
    // 右列也跟着作废（读的是实际跑过的那段 SQL）→ 再跑一次才按新定义给结果
    await expectPanelCleared(dialog)
    await showPreview(dialog)
    await waitFor(() => expect(outputNames(dialog)).toEqual(['站点', '会员ID']))
  })

  it('改了 SQL 正文后旧预览作废；再运行一次才有新结果', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await toSqlMode(dialog)
    await typeSql(dialog, 'SELECT * FROM 订单明细')
    await showPreview(dialog)
    await waitFor(() => expect(dialog.querySelector('.cwork__preview-table')).not.toBeNull())

    await typeSql(dialog, 'SELECT * FROM 会员明细')
    await waitFor(() => expect(dialog.querySelector('.cwork__preview-table')).toBeNull())

    await showPreview(dialog)
    await waitFor(() => expect(dialog.querySelector('.cwork__preview-table')).not.toBeNull())
    expect(lastPreviewSql()).toContain('会员明细')
  })

  it('预览回来得比"改配置"晚时也要丢掉（旧定义的结果不许冒出来）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await toSqlMode(dialog)
    await typeSql(dialog, 'SELECT * FROM 订单明细')

    // 让这次预览悬在半空：先改配置（作废），再让它回来
    let release: (value: unknown) => void = () => {}
    mockSql.run.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve
        }) as never,
    )
    await userEvent.click(within(dialog).getByRole('button', { name: '运行预览' }))
    await typeSql(dialog, 'SELECT * FROM 会员明细')
    act(() => release(previewOk))
    await waitFor(() => expect(dialog.querySelector('.cwork__preview-table')).toBeNull())
  })

  it('点徽章换主表：先问一句（会失去已配的关联），确认了才换', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)

    const primary = () =>
      [...dialog.querySelectorAll('.cjoin__card')]
        .filter((c) =>
          (c.querySelector('.cjoin__card-badge') as HTMLElement | null)?.textContent?.startsWith(
            '主表',
          ),
        )
        .map((c) => c.querySelector('.cjoin__card-title')?.textContent)

    // 用户："点击 badge 切换主表时，弹一个弹窗：确认切换 x 为主表吗？将失去所有已配置的关联关系"
    await userEvent.click(within(dialog).getByRole('button', { name: '设为主表 会员明细 v1' }))
    const confirm = await screen.findByRole('dialog', { name: '切换主表' })
    expect(confirm.textContent).toContain(
      '确认切换「会员明细」为主表吗？将失去所有已配置的关联关系',
    )
    // 还没换：主表仍是订单明细
    expect(primary()).toEqual(['订单明细'])

    // 取消 → 什么都没变
    await userEvent.click(within(confirm).getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '切换主表' })).toBeNull())
    expect(primary()).toEqual(['订单明细'])

    // 再来一次，确认 → 换过去：原来那些连线的条件指向的是旧主表的列，一律作废
    await userEvent.click(within(dialog).getByRole('button', { name: '设为主表 会员明细 v1' }))
    await userEvent.click(
      within(await screen.findByRole('dialog', { name: '切换主表' })).getByRole('button', {
        name: '切换',
      }),
    )
    await waitFor(() => expect(primary()).toEqual(['会员明细']))

    /**
     * 换完是**一张干净的星形**：不自动补条件（用户："切换主表后，反而出现了条件"），
     * 而且画布按新主表**重排一次**（用户："没有重新排列，看起来很混乱"）——主表回到第 0 列。
     */
    const left = (title: string) => {
      const node = [...dialog.querySelectorAll('.jcanvas__node')].find(
        (el) => el.querySelector('.cjoin__card-title')?.textContent === title,
      ) as HTMLElement
      return Number(node.style.left.replace('px', ''))
    }
    expect(dialog.querySelector('.cjoin__pill--empty')?.textContent).toContain('未设条件')
    expect(within(dialog).getByRole('button', { name: '下一步' })).toBeDisabled()
    await waitFor(() => expect(left('会员明细')).toBe(0))
    expect(left('订单明细')).toBeGreaterThan(0)

    // 点开这条线配一次（草稿就是同名列那条）→ 能往下走了，FROM 也换成新主表
    await attachTable(dialog, '订单明细', '会员明细')
    await showPreview(dialog)
    await waitFor(() => expect(lastPreviewSql()).toContain('FROM "会员明细" a'))
    expect(lastPreviewSql()).toContain('ON a."会员ID" = b."会员ID"')
    expect(within(dialog).getByRole('button', { name: '下一步' })).toBeEnabled()
  })

  it('没配过任何关联时换主表：不问（没什么可失去的）', async () => {
    // 字段读不出来 → 两条线都还没有条件（没有任何"已配置的关联关系"可失去）
    mockDataset.listVersionFields.mockImplementation((async () => []) as never)
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await openSourcePicker(dialog)
    await pickSource(/^订单明细$/)
    await pickSource(/^会员明细$/) // 只选了两份来源，条件还是空的

    await userEvent.click(within(dialog).getByRole('button', { name: '设为主表 会员明细 v1' }))
    expect(screen.queryByRole('dialog', { name: '切换主表' })).toBeNull()
    // 直接换了：新主表那枚写「主表 a」，另一张的线还在（写着它在 SQL 里的表别名 b）
    await waitFor(() =>
      expect([...dialog.querySelectorAll('.cjoin__card-badge')].map((b) => b.textContent)).toEqual([
        '主表 a',
        '表别名 b',
      ]),
    )
  })

  it('可以用 × 移除来源（选错了不用重开）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)

    await userEvent.click(
      within(dialog).getByRole('button', {
        name: '移除来源 会员明细 v1',
      }),
    )
    expect(
      Array.from(dialog.querySelectorAll('.cjoin__card-title')).map((el) => el.textContent),
    ).toEqual(['订单明细'])
    // 只剩一个来源照样能往下走（关联是可选的），画布上也就剩那一张卡片
    await waitFor(() => expect(dialog.querySelectorAll('.jcanvas__node')).toHaveLength(1))
    expect(within(dialog).getByRole('button', { name: '下一步' })).toBeEnabled()

    // 再把这一个也移除 → 没有来源，才真的走不了
    await userEvent.click(
      within(dialog).getByRole('button', {
        name: /^移除来源 订单明细/,
      }),
    )
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: '下一步' })).toBeDisabled(),
    )
  })

  it('删掉来源再加回来：字段回到默认（全选、原名），不记上一次去掉的', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await showPreview(dialog)
    await waitFor(() => expect(outputNames(dialog)).toEqual(['站点', '会员ID', '城市']))

    // 卡片里勾掉「站点」+ 把「会员ID」改个名
    await toggleFieldInCard(dialog, 0, '订单明细', '站点')
    await renameFieldInCard(dialog, 0, '订单明细', '会员ID', '会员号')
    await showPreview(dialog)
    await waitFor(() => expect(outputNames(dialog)).toEqual(['会员号', '城市']))

    // 用户："数据集选了对应字段，删了再加，应该是回复默认，而不是按上一次删的来"
    await userEvent.click(within(dialog).getByRole('button', { name: '移除来源 订单明细 v2' }))
    await waitFor(() => expect(dialog.querySelectorAll('.jcanvas__node')).toHaveLength(1))
    await openSourcePicker(dialog)
    await pickSource(/^订单明细$/)
    await attachTable(dialog, '订单明细', '会员明细')
    await showPreview(dialog)

    // 加回来的这份是新的一次选择：列都在、名字都是原名
    // （顺序跟着链走：重选之后会员明细是主表，它的「城市」排在最前）
    await waitFor(() => expect(outputNames(dialog)).toEqual(['城市', '站点', '会员ID']))
    const card = await expandFields(dialog, 1) // 会员明细成了主表，加回来的排在第二张
    expect(
      (within(card).getByLabelText('保留字段 订单明细.站点') as HTMLInputElement).checked,
    ).toBe(true)
    expect(within(card).getByRole('button', { name: '字段名 订单明细.会员ID' }).textContent).toBe(
      '会员ID',
    )
  })
})
