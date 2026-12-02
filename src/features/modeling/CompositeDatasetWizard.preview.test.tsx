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

describe('CompositeDatasetWizard · 预览与字段步', () => {
  it('按选中的来源顺序跑只读 SQL（带行数上限），配置页就会自动跑一次', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)

    // 配置页上就能看见字段与预览（不用先点"下一步"）
    await showPreview(dialog) // 配置页不再自动预览：点一次「运行预览」
    const calls = mockSql.run.mock.calls
    const last = calls[calls.length - 1]
    expect(last[0]).toEqual(['v2', 'w1']) // 顺序 = 选中的顺序
    expect(last[2]).toBe(200) // 只预览，不拉全量
    // 预览也要带上别名：不带的话，用户按别名写的 SQL 会报「表不存在，Did you mean "v1"?」
    expect(last[3]).toEqual(['订单明细', '会员明细'])

    // 进第二步会**再**跑一次（与另外四个来源一致：进入预览步刷新）
    mockSql.run.mockClear()
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await waitFor(() => expect(mockSql.run).toHaveBeenCalledTimes(1))
  })

  it('配置页上就标出「别名 → 数据集·版本」，并且能看到数据', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)

    // 别名（= SQL 里的表名）就在左列每个来源行上
    const aliases = await waitFor(() => {
      const names = Array.from(dialog.querySelectorAll('.cjoin__card-title'))
      if (names.length === 0) throw new Error('还没有来源行')
      return names.map((el) => el.textContent)
    })
    expect(aliases).toEqual(['订单明细', '会员明细'])
    const rows = Array.from(dialog.querySelectorAll('.jcanvas__node')).map((el) => el.textContent)
    expect(rows[0]).toContain('订单明细')
    expect(rows[1]).toContain('v1')

    // 数据预览就在下方（不再有页签），标题直接写着；数据要点了「运行预览」才有
    expect(dialog.querySelector('.cwork__output-title')?.textContent).toBe('数据预览')
    await showPreview(dialog)
    await waitFor(() => expect(within(dialog).getByText('APP')).toBeInTheDocument())
    expect(within(dialog).getByText('北京')).toBeInTheDocument()
  })

  it('改别名后：生成的那段 SQL 用新表名，预览也把新别名一起发过去', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)

    await renameAlias(dialog, '订单明细 v2', 'orders')
    expect(aliasText(dialog, 0)).toBe('orders')

    // 改别名 = 改定义 → 旧预览作废，得再运行一次（用户："配置好之后运行再有预览"）
    await showPreview(dialog)
    // SQL 里能引用的表名跟着改（可视化那条路现算，不进编辑器）
    await waitFor(() => expect(lastPreviewSql()).toContain('FROM "orders" a'))
    // 别名一起发过去（否则预览按 v1/v2 注册视图，SQL 必然报"表不存在"）
    await waitFor(() => {
      const calls = mockSql.run.mock.calls
      expect(calls[calls.length - 1]?.[3]).toEqual(['orders', '会员明细'])
    })
  })

  it('步骤 2 与另外四个来源同一页：左「字段」右「数据预览」，复用同一套组件', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await waitFor(() => expect(mockSql.run).toHaveBeenCalled())

    // 标准正文 + 左字段右预览（与文件 / 粘贴 / 插件来源完全同一套结构）
    expect(dialog.querySelector('.file-import-dialog__meta')).not.toBeNull()
    expect(dialog.querySelector('.wizard__split')).not.toBeNull()
    expect(
      Array.from(dialog.querySelectorAll('.wizard__box-title')).map((el) => el.textContent),
    ).toEqual(['字段', `数据预览（前 ${previewOk.data.rows.length} 行）`])
    // 字段区与另外四个来源**同一个组件**（徽章列表）：一行一枚类型徽章 + 列名
    expect(dialog.querySelector('.schema-field-list')).not.toBeNull()
    expect(dialog.querySelectorAll('.schema-field-list__row')).toHaveLength(3)
    expect(
      Array.from(dialog.querySelectorAll('.schema-field-list__name')).map((el) => el.textContent),
    ).toEqual(['站点', '会员ID', '城市'])
    // 行是按钮：点开配**显示格式**（格式归格式，改名/去留在第 1 步的卡片里）
    expect(
      Array.from(dialog.querySelectorAll('.schema-field-list__row')).map((r) => r.tagName),
    ).toEqual(['BUTTON', 'BUTTON', 'BUTTON'])
    expect(dialog.querySelector('.data-preview-table')).not.toBeNull()

    // 数据也在这一页
    expect(within(dialog).getByText('APP')).toBeInTheDocument()
    expect(within(dialog).getByText('北京')).toBeInTheDocument()
  })

  it('第 2 步能点开配显示格式（继承来的先显示出来），配过的随投影一起提交', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    // 这次预览里有一个**数值列**（gmv）——数值格式（千分位）只在数值列上谈得上
    mockSql.run.mockResolvedValue({
      data: {
        version_id: 'v1',
        columns: [
          { name: '站点', dtype: 'string', kind: 'dimension' as const },
          { name: 'gmv', dtype: 'decimal', kind: 'measure' as const },
        ],
        rows: [
          ['APP', 1288.5],
          ['WEB', 640],
        ],
        run: { status: 'succeeded', row_count: 2, elapsed_ms: 5, limit: 200 },
        quality: [],
      },
      issues: [],
    } as never)

    // 来源列继承来的格式（后端解析：看来源版本已落库的 fields）
    mockModel.outputDisplays.mockResolvedValue({
      gmv: {
        display_format: 'thousands',
        display_decimals: 2,
        display_thousands: true,
        null_display: '',
        display_align: 'auto',
        display_valign: 'top',
        display_max_len: 0,
        display_prefix: '',
        display_suffix: '',
        display_wrap: false,
        display_unit: 'none',
        display_negative: 'minus',
        display_date_format: 'iso',
        display_boolean_style: 'yesno',
        display_boolean_true: '',
        display_boolean_false: '',
        display_as_text: false,
      },
    } as never)

    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await waitFor(() => expect(mockSql.run).toHaveBeenCalled())

    // 继承来的格式先显示在那一行上（"第二步看到的 = 落库的"）
    await waitFor(() =>
      expect(dialog.querySelector('.schema-field-list__format')?.textContent).toContain('千分位'),
    )

    // 点那一行 → 打开**同一个** FormatEditor；类型那一栏锁着（产物的类型由 SQL 决定）
    const rows = dialog.querySelectorAll('.schema-field-list__row')
    await userEvent.click(rows[1] as HTMLElement)
    expect(screen.getByLabelText('格式类型')).toBeInTheDocument()
    expect(screen.queryByLabelText('编辑字段名称与类型')).toBeNull()
    // 改成百分比
    await userEvent.click(screen.getByRole('button', { name: '格式类型' }))
    await userEvent.click(screen.getByRole('option', { name: '百分比' }))
    await userEvent.click(screen.getByRole('button', { name: '保存' }))

    // 走完流程：配过的这一列随投影提交，没配过的列连键都不出现
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await typeName(dialog)
    await confirmImport(dialog)
    await waitFor(() => expect(mockModel.createComposite).toHaveBeenCalledTimes(1))
    const output = mockModel.createComposite.mock.calls[0][0].output ?? []
    expect(output[1]).toMatchObject({
      source: 'gmv',
      display: { display_format: 'percent', display_thousands: false },
    })
    expect(output[0].display).toBeUndefined()
  })

  it('第 2 步的字段区不能改名/去留（那些在卡片里，与另外四个来源一致）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await showPreview(dialog)

    // 第 1 步：卡片里的字段列表改名（右列只读，改名入口只有这一个）
    await renameFieldInCard(dialog, 0, '订单明细', '站点', '站点名称')

    // 第 2 步：字段区只展示（没有输入框），显示的就是改过之后的名字
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await waitFor(() => expect(mockSql.run).toHaveBeenCalled())
    expect(dialog.querySelectorAll('.schema-field-list input')).toHaveLength(0)
    expect(
      Array.from(dialog.querySelectorAll('.schema-field-list__name')).map((el) => el.textContent),
    ).toEqual(['站点名称', '会员ID', '城市'])

    // 走完流程：投影随定义一起提交（第 1 步改的那一份）
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await typeName(dialog)
    await confirmImport(dialog)
    await waitFor(() => expect(mockModel.createComposite).toHaveBeenCalledTimes(1))
    // 落库的定义里，列名已经是 SQL 自己的事（不再另发一份投影去改名/去列）
    expect(mockModel.createComposite.mock.calls[0][0].output).toBeNull()
    expect(mockModel.createComposite.mock.calls[0][0].sql).toContain('a."站点" AS "站点名称"')
  })

  it('步骤 2 只列会真的进产物的字段（去掉的列在卡片里管理）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await showPreview(dialog) // 配置页不再自动预览：点一次「运行预览」

    // 卡片里去掉「站点」
    await toggleFieldInCard(dialog, 0, '订单明细', '站点')
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await waitFor(() => expect(mockSql.run).toHaveBeenCalled())

    expect(
      Array.from(dialog.querySelectorAll('.schema-field-list__name')).map((el) => el.textContent),
    ).toEqual(['会员ID', '城市'])
    expect(dialog.querySelector('.file-import-dialog__rowcount')?.textContent).toContain('2 列')
  })

  it('右列「输出字段」只剩 字段名 / 来源 两列，而且是**只读**的', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await showPreview(dialog) // 配置页不再自动预览：点一次「运行预览」

    const panel = dialog.querySelector('.cof') as HTMLElement
    expect(Array.from(panel.querySelectorAll('thead th')).map((el) => el.textContent)).toEqual([
      '字段名',
      '来源',
    ])
    // 没有"类型/样例"这两列的文字
    expect(panel.textContent).not.toContain('样例')
    expect(panel.textContent).not.toContain('类型')
    // 没有勾、也没有输入框：勾选与改名都在卡片的字段列表上（用户："去掉勾选与改名"）
    expect(panel.querySelectorAll('input[type="checkbox"]')).toHaveLength(0)
    expect(panel.querySelectorAll('input')).toHaveLength(0)
    // 字段名与来源都来自**定义**（生成的 SQL 的 SELECT 清单 + 来源别名）
    expect(outputNames(dialog)).toEqual(['站点', '会员ID', '城市'])
    expect(panel.querySelector('.ofields__origin')?.textContent).toContain('订单明细')
    expect(mockModel.outputOrigins).toHaveBeenCalled()

    // 类型在第 2 步（共用那一页的字段徽章列表 + 数据预览）
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await waitFor(() => expect(dialog.querySelector('.schema-field-list')).not.toBeNull())
    expect(dialog.querySelector('.schema-field-list__row')).not.toBeNull()
  })

  it('去掉的列不留在右列（它还在卡片里，随时能勾回来）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await showPreview(dialog)
    await waitFor(() => expect(outputNames(dialog)).toEqual(['站点', '会员ID', '城市']))

    const card = await expandFields(dialog, 0)
    const tick = within(card).getByLabelText('保留字段 订单明细.站点') as HTMLInputElement
    await userEvent.click(tick)
    // 勾掉 = 不进产物 → 右列（按实际跑的那段 SQL 来）先清空，重跑预览后就不再列它
    await expectPanelCleared(dialog)
    await showPreview(dialog)
    await waitFor(() => expect(outputNames(dialog)).toEqual(['会员ID', '城市']))

    // 卡片里勾回来
    await userEvent.click(tick)
    await showPreview(dialog)
    await waitFor(() => expect(outputNames(dialog)).toEqual(['站点', '会员ID', '城市']))
  })

  it('改字段名 / 取消勾选都只影响**定义**（生成的 SQL），手写那一支的正文一个字都不动', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await showPreview(dialog) // 配置页不再自动预览：点一次「运行预览」

    // 卡片里改名 + 勾掉「会员ID」（右列只读，两个动作都在卡片上）
    await renameFieldInCard(dialog, 0, '订单明细', '站点', '站点名称')
    await toggleFieldInCard(dialog, 0, '订单明细', '会员ID')

    // 右列先回到空（上一份结果作废）
    await expectPanelCleared(dialog)

    // 重跑预览：右列与数据表一起按新定义来（改过名的列头、去掉的列不出现）
    await showPreview(dialog)
    await waitFor(() => expect(outputNames(dialog)).toEqual(['站点名称', '城市']))
    const headers = () =>
      Array.from(dialog.querySelectorAll('.cwork__preview-table thead th'))
        .map((el) => el.textContent ?? '')
        .join('|')
    await waitFor(() => expect(headers()).toContain('站点名称'))
    expect(headers()).not.toContain('会员ID')

    // 手写 SQL 那一支的**正文**没被改写（可视化只是一份生成器），而且两份草稿是隔离的：
    // 切过去看的是 SQL 那条路自己的产物（还没跑，所以没有表、也没有字段）
    await toSqlMode(dialog)
    expect(sqlValue(dialog)).not.toContain('站点名称')
    expect(dialog.querySelector('.cwork__preview-table')).toBeNull()
    expect(dialog.querySelectorAll('.ofields__name')).toHaveLength(0)

    // 以**可视化**那条路走完：改名/去列都写在那段生成的 SQL 里，不再另发一份投影
    await userEvent.click(within(dialog).getByRole('tab', { name: '可视化关联' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await typeName(dialog)
    await confirmImport(dialog)
    await waitFor(() => expect(mockModel.createComposite).toHaveBeenCalledTimes(1))
    const created = mockModel.createComposite.mock.calls[0][0]
    expect(created.output).toBeNull()
    expect(created.sql).toContain('a."站点" AS "站点名称"')
    // 去掉的列不进 SELECT（JOIN 的 ON 里还是会引用它——关联条件与"进不进产物"是两件事）
    const selectList = created.sql.slice(0, created.sql.indexOf('FROM'))
    expect(selectList).not.toContain('会员ID')
  })

  it('没改过任何列就不提交投影（保持"SQL 原样执行"的旧行为）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await showPreview(dialog) // 配置页不再自动预览：点一次「运行预览」
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))

    // fillConfig 把同名的「会员ID」勾掉了（那是这一次选择的动作）→ 摘要要如实说
    expect(within(dialog).getByText(/去掉 1 列/)).toBeInTheDocument()
    // 名称在确认页填（跟另外四个来源一致）
    await typeName(dialog)
    await confirmImport(dialog)
    await waitFor(() => expect(mockModel.createComposite).toHaveBeenCalledTimes(1))
    expect(mockModel.createComposite.mock.calls[0][0].output).toBeNull()
  })

  it('右列不再有"全选/全不选"的勾；勾选只在卡片的字段列表上（表头那枚）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await showPreview(dialog)

    // 右列里一个勾都没有（全选/全不选那一枚随勾选列一起删掉了）
    expect(dialog.querySelectorAll('.ofields input')).toHaveLength(0)
    expect(dialog.querySelector('.ofields thead')?.textContent).toContain('字段名')

    // 卡片的字段列表上那枚：一键全不选 / 全选（C1 加的，右列只跟着结果变）
    const card = await expandFields(dialog, 0)
    const ticks = () =>
      Array.from(card.querySelectorAll('.cjoin__col-tick:not(:disabled)')) as HTMLInputElement[]
    await userEvent.click(within(card).getByLabelText('全部不保留 订单明细'))
    expect(ticks().every((b) => !b.checked)).toBe(true)
    // 这一屏的列都去掉了 → 重跑预览后右列只剩另一张表那一列（不是"淡下去还能勾回来"）
    await showPreview(dialog)
    await waitFor(() => expect(outputNames(dialog)).toEqual(['城市']))

    await userEvent.click(within(card).getByLabelText('全部保留 订单明细'))
    expect(ticks().every((b) => b.checked)).toBe(true)
    await showPreview(dialog)
    await waitFor(() => expect(outputNames(dialog)).toEqual(['站点', '会员ID', '城市']))
  })

  it('输出字段名重复 / 全不勾：当场说清楚，也不给往下走', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await showPreview(dialog) // 配置页不再自动预览：点一次「运行预览」

    // 把会员明细的「城市」改成「站点」→ 与前面那张表的列撞名（改名在卡片里）：
    // 右列不再重复这一句（卡片那行红着 + 警告牌里列着），但「下一步」按住并说清为什么
    await renameFieldInCard(dialog, 1, '会员明细', '城市', '站点')
    expect(dialog.querySelectorAll('.cjoin__col--conflict')).toHaveLength(1)
    expect(within(dialog).queryByText(/重复/)).toBeNull()
    expect(within(dialog).getByRole('button', { name: '下一步' })).toBeDisabled()
    expect(within(dialog).getByRole('button', { name: '下一步' }).getAttribute('title')).toContain(
      '没进产物',
    )

    // 改回去
    await renameFieldInCard(dialog, 1, '会员明细', '城市', '城市')
    expect(within(dialog).queryByText(/重复/)).toBeNull()

    // 卡片表头那枚一键全不选（不用一列一列点）
    const card = await expandFields(dialog, 0)
    await userEvent.click(within(card).getByLabelText('全部不保留 订单明细'))
    expect(within(card).getByLabelText('保留字段 订单明细.站点')).not.toBeChecked()
    // 另一张表还有一列 → 还不算"一列都不留"（重跑预览后右列只剩它）
    await showPreview(dialog)
    await waitFor(() => expect(outputNames(dialog)).toEqual(['城市']))
    expect(within(dialog).getByRole('button', { name: '下一步' })).toBeEnabled()

    // 把最后这一列也去掉 → 当场说清（产物不能没有列），也不给往下走
    const other = await expandFields(dialog, 1)
    await userEvent.click(within(other).getByLabelText('保留字段 会员明细.城市'))
    expect(await within(dialog).findByText('至少要保留一个输出字段')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: '下一步' })).toBeDisabled()
  })

  it('自定义字段：来源写「自定义字段」，引用到哪张表就跟着哪张表出现', async () => {
    // 产物的第三列是「新建字段」里那条公式产出的（名字与片段的 name 一致）
    mockSql.run.mockResolvedValue({
      ...previewOk,
      data: {
        ...previewOk.data,
        columns: [
          ...previewOk.data.columns,
          { name: '两倍站点', dtype: 'double', kind: 'measure' as const },
        ],
        rows: [
          ['APP', '北京', 2],
          ['WEB', '上海', 3],
        ],
      },
    } as never)
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    // 公式引用第一张表的列（SQL 片段里的表别名 a = 主表）
    await createDeriveField(dialog, '两倍站点', 'a."站点" * 2')
    await showPreview(dialog)

    const origins = () =>
      Array.from(dialog.querySelectorAll('.ofields__origin')).map((el) => el.textContent)
    await waitFor(() => expect(outputNames(dialog)).toEqual(['站点', '会员ID', '城市', '两倍站点']))
    // 普通列写来源的表名；自定义字段不装成有表，如实写「自定义字段」
    await waitFor(() =>
      expect(origins()).toEqual(['订单明细', '订单明细', '会员明细', '自定义字段']),
    )

    // 它引用了「订单明细」的列 → 选中那张卡时它跟着一起出现
    await clickSourceRow(dialog, 0)
    await waitFor(() => expect(outputNames(dialog)).toEqual(['站点', '会员ID', '两倍站点']))
    // 选中另一张（它没引用）→ 不出现
    await clickSourceRow(dialog, 1)
    await waitFor(() => expect(outputNames(dialog)).toEqual(['城市']))

    // 卡片里不给它入口：卡片的字段列表只有这张表自己的列
    const card = await expandFields(dialog, 0)
    expect(within(card).queryByText('两倍站点')).toBeNull()
  })

  it('SQL 跑不通（校验问题）时逐条列出，且不给进确认', async () => {
    mockSql.run.mockResolvedValue({
      data: null,
      issues: [
        { target: 'sql', code: 'invalid_sql', message: '只接受 SELECT 查询（或 WITH … SELECT）' },
      ],
    } as never)
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))

    expect(await within(dialog).findByText('这段 SQL 还不能跑')).toBeInTheDocument()
    expect(within(dialog).getByText(/只接受 SELECT 查询/)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: '下一步' })).toBeDisabled()
  })

  it('执行失败（超时等）显示错误，也不给进确认', async () => {
    mockSql.run.mockRejectedValue(new Error('查询超过 30 秒已中断'))
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))

    expect(await within(dialog).findByText(/查询超过 30 秒已中断/)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: '下一步' })).toBeDisabled()
  })
})

it('配置页：字段与预览就在 SQL 下方，预览行数用 Eidon 的 Select（不是浏览器默认下拉）', async () => {
  renderWizard()
  const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
  await fillConfig(dialog)
  await showPreview(dialog) // 配置页不再自动预览：点一次「运行预览」

  // 结构：工作区在上、输出（字段/预览）在下（同一块工作区，不套卡片）
  const split = dialog.querySelector('.cwork__split') as HTMLElement
  const output = dialog.querySelector('.cwork__output') as HTMLElement
  expect(split).not.toBeNull()
  expect(output).not.toBeNull()
  expect(split.compareDocumentPosition(output) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(dialog.querySelectorAll('.wizard select')).toHaveLength(0)

  // 行数下拉就在「数据预览」标题那一行，一直可见
  await waitFor(() =>
    expect(within(dialog).getByRole('button', { name: '预览行数' })).toBeInTheDocument(),
  )
  mockSql.run.mockClear()
  await userEvent.click(within(dialog).getByRole('button', { name: '预览行数' }))
  // 浮层是 portal 到 body 的，所以不在 dialog 里找
  const list = await screen.findByRole('listbox', { name: '预览行数' })
  await userEvent.click(within(list).getByRole('option', { name: '前 50 行' }))
  await waitFor(() => expect(mockSql.run).toHaveBeenCalledTimes(1))
  expect(mockSql.run.mock.calls[0][2]).toBe(50)
})

it('上下分隔条：上半与下半都有最小高度，拖不出可用范围', async () => {
  renderWizard()
  const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
  await fillConfig(dialog)

  const splitter = within(dialog).getByRole('separator', { name: '调整配置与预览区域高度' })
  splitter.focus()
  // 一直往下压 → 停在输出区的最小高度（120），不会把下面压没
  await userEvent.keyboard('{End}{End}{End}')
  await waitFor(() => expect(splitter.getAttribute('aria-valuenow')).toBe('120'))
  // 一直往上顶 → 停在最大值（jsdom 量不到容器高度，用兜底 600）
  await userEvent.keyboard('{Home}{Home}{Home}')
  await waitFor(() => expect(splitter.getAttribute('aria-valuenow')).toBe('600'))
  expect(splitter.getAttribute('aria-valuemin')).toBe('120')
})

it('分隔条能拖也能用键盘调（只有鼠标能用的话键盘用户就调不了）', async () => {
  renderWizard()
  const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
  await fillConfig(dialog)
  await showPreview(dialog) // 配置页不再自动预览：点一次「运行预览」

  const splitter = within(dialog).getByRole('separator', {
    name: '调整配置与预览区域高度',
  })
  expect(splitter.getAttribute('aria-valuenow')).toBe('200')
  splitter.focus()
  await userEvent.keyboard('{ArrowUp}{ArrowUp}{ArrowDown}')
  await waitFor(() => expect(splitter.getAttribute('aria-valuenow')).toBe('224'))
  // 夹在边界里，不会拖到看不见
  await userEvent.keyboard('{End}')
  await waitFor(() => expect(splitter.getAttribute('aria-valuenow')).toBe('120'))
})
