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

describe('CompositeDatasetWizard · 确认步', () => {
  it('确认页给出摘要（名称 / 来源别名），确认后创建并立刻跑一次', async () => {
    mockModel.createComposite.mockResolvedValue({
      dataset: { id: 'dx', name: '订单 × 会员' },
      model: { id: 'm1' },
    } as never)
    mockModel.run.mockResolvedValue({ job: { id: 'j1' }, version_id: 'nv' } as never)
    const { onCreated } = renderWizard('p1')

    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await waitFor(() => expect(mockSql.run).toHaveBeenCalled())
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))

    // 摘要：名称是**可填的输入框**（与另外四个来源的确认页一致；配置页已经没有它了）
    expect((within(dialog).getByLabelText('数据集名称') as HTMLInputElement).value).toBe('')
    await typeName(dialog)
    const summary = dialog.querySelector('.wizard__summary-list') as HTMLElement
    expect(summary.textContent).toContain('订单明细 →')
    expect(summary.textContent).toContain('会员明细 →')
    // confirm step no longer shows that SQL block nor the bottom hint sentence
    expect(dialog.querySelector('.composite-summary__sql')).toBeNull()

    // 名称在确认页填（跟另外四个来源一致）
    await typeName(dialog)
    await confirmImport(dialog)

    await waitFor(() => expect(mockModel.createComposite).toHaveBeenCalledTimes(1))
    const input = mockModel.createComposite.mock.calls[0][0]
    expect(input.name).toBe('订单 × 会员')
    expect(input.project_id).toBe('p1')
    expect(input.source_version_ids).toEqual(['v2', 'w1'])
    // 别名（SQL 里的表名）随定义一起提交
    expect(input.source_aliases).toEqual(['订单明细', '会员明细'])
    // 建完立刻后台跑一次，产出 v1（与其它来源"确认即开始导入"一致）
    await waitFor(() => expect(mockModel.run).toHaveBeenCalledWith('m1'))
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('dx'))
  })

  it('点「导入」先弹核对卡（名称 / 来源 / 规模）：核对过才建，取消就什么都不建', async () => {
    mockModel.createComposite.mockResolvedValue({
      dataset: { id: 'dx', name: '订单 × 会员' },
      model: { id: 'm1' },
    } as never)
    mockModel.run.mockResolvedValue({ job: { id: 'j1' }, version_id: 'nv' } as never)
    renderWizard('p1')

    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await waitFor(() => expect(mockSql.run).toHaveBeenCalled())
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await typeName(dialog)

    // 「导入」不再直接提交：先把最要紧的三件事摊出来核对一遍
    await userEvent.click(within(dialog).getByRole('button', { name: '导入' }))
    const card = await screen.findByRole('dialog', { name: '确认导入' })
    expect(within(card).getByText('订单 × 会员')).toBeInTheDocument()
    // 来源：别名 → 数据集 · 版本（两份来源各一条）
    const sources = card.querySelector('.wizard__summary-list') as HTMLElement
    expect(sources.textContent).toContain('订单明细 → 订单明细 · v2')
    expect(sources.textContent).toContain('会员明细 → 会员明细 · v1')
    // 规模：预览出来的行 × 列
    expect(within(card).getByText('2 行 · 3 列')).toBeInTheDocument()
    expect(mockModel.createComposite).not.toHaveBeenCalled()

    // 取消：退回最后一页，什么都没建（连惰性创建都不该发生）
    await userEvent.click(within(card).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog', { name: '确认导入' })).toBeNull()
    expect(mockModel.createComposite).not.toHaveBeenCalled()

    // 再点一次并确认：这才真的建（建完交给宿主关窗 / 跳转）
    await userEvent.click(within(dialog).getByRole('button', { name: '导入' }))
    await userEvent.click(
      within(await screen.findByRole('dialog', { name: '确认导入' })).getByRole('button', {
        name: '确认',
      }),
    )
    await waitFor(() => expect(mockModel.createComposite).toHaveBeenCalledTimes(1))
  })

  it('数据集建好了但第一次运行没起来：如实说明，并给一条"去这份数据集"的路', async () => {
    mockModel.createComposite.mockResolvedValue({
      dataset: { id: 'dx', name: '订单 × 会员' },
      model: { id: 'm1' },
    } as never)
    mockModel.run.mockRejectedValue(new Error('这个数据集没有可查询的版本'))
    const { onCreated } = renderWizard()

    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await waitFor(() => expect(mockSql.run).toHaveBeenCalled())
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await typeName(dialog)
    await confirmImport(dialog)

    expect(
      await within(dialog).findByText(/数据集与定义已经建好，但第一次运行没起来/),
    ).toBeInTheDocument()
    // 不自动跳走（否则用户以为全成功了）
    expect(onCreated).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: '去这份数据集' }))
    expect(onCreated).toHaveBeenCalledWith('dx')
  })

  it('创建被后端拒绝时把原因显示出来，停在确认页', async () => {
    mockModel.createComposite.mockRejectedValue(new Error('只接受 SELECT 查询（或 WITH … SELECT）'))
    renderWizard()

    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await waitFor(() => expect(mockSql.run).toHaveBeenCalled())
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await typeName(dialog)
    await confirmImport(dialog)

    // 报错显示在核对卡上（它是嵌套的模态，不在向导卡片的 DOM 里）；向导还在（核对卡开着时它是 aria-hidden）
    expect(await screen.findByText(/只接受 SELECT 查询/)).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: '新建数据集', hidden: true })).toBeInTheDocument()
  })

  it('可以退回上一步改配置（回到预览会重跑，不拿旧预览糊弄）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await showPreview(dialog) // 配置页不再自动预览：点一次「运行预览」

    mockSql.run.mockClear()
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await waitFor(() => expect(mockSql.run).toHaveBeenCalledTimes(1)) // 进预览步重跑一次
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    mockSql.run.mockClear()
    await userEvent.click(within(dialog).getByRole('button', { name: '上一步' }))

    // 回到预览步 → 重新跑一次（不拿旧预览糊弄）
    await waitFor(() => expect(mockSql.run).toHaveBeenCalledTimes(1))
  })
})
