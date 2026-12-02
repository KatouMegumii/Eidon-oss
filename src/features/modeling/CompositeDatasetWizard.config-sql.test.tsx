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

describe('CompositeDatasetWizard · 配置步 · 双模式与 SQL', () => {
  it('步骤 1 是工作区（贴齐边界）；步骤 2/3 与另外四个来源同一页（带内边距的正文）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })

    expect(dialog.className).toContain('composite-import')
    expect(dialog.querySelector('.composite-import__content')).not.toBeNull()
    expect(dialog.querySelector('.file-import-dialog__body')).toBeNull()

    await fillConfig(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await waitFor(() => expect(mockSql.run).toHaveBeenCalled())

    // 步骤 2 是标准正文：不再有自己的工作区，用的是五个来源共用的那一页
    expect(dialog.querySelector('.file-import-dialog__body')).not.toBeNull()
    expect(dialog.querySelector('.composite-import__content')).toBeNull()
    expect(dialog.querySelector('.cwork')).toBeNull()
    expect(dialog.querySelector('.cjoin')).toBeNull()
    expect(dialog.querySelector('.wizard__split')).not.toBeNull()

    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    expect(dialog.querySelector('.file-import-dialog__body')).not.toBeNull()
    expect(dialog.querySelector('.wizard__summary')).not.toBeNull()
  })

  it('默认是「可视化关联」：可拖可缩放的节点画布（贝塞尔连线 + 线上胶囊 + 右上角三个按钮）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)

    // 默认就是低代码那条入口（SQL 编辑器此时不占屏）
    expect(
      within(dialog).getByRole('tab', { name: '可视化关联' }).getAttribute('aria-selected'),
    ).toBe('true')

    // 两张节点卡片（主表 + 一个扇出），卡片头上写清是哪份数据
    await waitFor(() => expect(dialog.querySelectorAll('.jcanvas__node')).toHaveLength(2))
    const first = dialog.querySelector('.jcanvas__node') as HTMLElement
    expect(first.textContent).toContain('主表')
    // 主表徽章带上它在 SQL 里的表别名（与旁边「表别名 b」同一套写法），颜色由 CSS 与星标统一
    const badges = Array.from(dialog.querySelectorAll('.cjoin__card-badge'))
    expect(badges.map((el) => el.textContent)).toEqual(['主表 a', '表别名 b'])
    expect(badges[0].className).toContain('cjoin__card-badge--primary')
    expect(badges[1].className).toContain('badge--gray')
    expect(
      Array.from(dialog.querySelectorAll('.cjoin__card-title')).map((el) => el.textContent),
    ).toEqual(['订单明细', '会员明细'])

    // 连线是贝塞尔曲线，连接类型做成一枚挂在曲线中点的胶囊
    const path = dialog.querySelector('.jcanvas__edges path') as SVGPathElement
    expect(path.getAttribute('d')).toContain('C')
    const pill = dialog.querySelector('.cjoin__pill') as HTMLElement
    expect(pill.textContent).toContain('左连接')
    expect((pill.parentElement as HTMLElement).style.left).not.toBe('')

    // 点这枚胶囊 = 配置**这条线**（用户："我希望还是回到通过点击连线中间 badge 的方式来设置链接"）：
    // 它是一枚按钮，点开的是这条线的关联弹窗（条件那几行的行为在 `TableRelationDialog.test.tsx` 里测）。
    expect(pill.tagName).toBe('BUTTON')
    await userEvent.click(pill)
    const relation = await screen.findByRole('dialog', { name: '关联 会员明细' })
    await userEvent.click(within(relation).getByRole('button', { name: '关闭' }))
    await waitFor(() => expect(document.querySelector('.flist')).toBeNull())

    // 参与关联的键在卡片上高亮列出来（折叠态就看得见）
    const keys = Array.from(dialog.querySelectorAll('.cjoin__key-name')).map((el) => el.textContent)
    expect(keys).toEqual(['会员ID', '会员ID'])

    // 右上角三个 icon only 按钮：放大 / 缩小 / 自适应，样式与"格式化/运行"同一档
    const zoom = ['放大', '缩小', '自适应屏幕']
    for (const label of zoom) {
      const button = within(dialog).getByRole('button', { name: label })
      expect(button.className).toContain('btn--tool')
    }
    // 缩放是**布局期**的（inline zoom），不是 transform: scale —— 后者会把文字拉伸糊
    const layer = () => dialog.querySelector('.jcanvas__layer') as HTMLElement
    const before = layer().style.zoom
    await userEvent.click(within(dialog).getByRole('button', { name: '放大' }))
    expect(layer().style.zoom).not.toBe(before)
    expect(Number(layer().style.zoom)).toBeGreaterThan(Number(before || 1))
    await userEvent.click(within(dialog).getByRole('button', { name: '自适应屏幕' }))
    expect(Number(layer().style.zoom)).toBeGreaterThan(0)
    // 平移在外层 wrapper 上（zoom 会把位移一起放大，所以不能和缩放同一层）
    expect((dialog.querySelector('.jcanvas__pan') as HTMLElement).style.transform).toContain(
      'translate(',
    )

    // 节点自己也能拖：拖卡片头 → 这个节点的位置变了
    const node = dialog.querySelectorAll('.jcanvas__node')[1] as HTMLElement
    const leftBefore = node.style.left
    const head = node.querySelector('.cjoin__card-head') as HTMLElement
    head.dispatchEvent(new MouseEvent('pointerdown', { clientX: 300, clientY: 200, bubbles: true }))
    // pointermove/up 派在节点上：冒泡到画布上的处理器（派在 dialog 上是不会往下传的）
    node.dispatchEvent(new MouseEvent('pointermove', { clientX: 380, clientY: 260, bubbles: true }))
    node.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    await waitFor(() =>
      expect((dialog.querySelectorAll('.jcanvas__node')[1] as HTMLElement).style.left).not.toBe(
        leftBefore,
      ),
    )
  })

  it('可视化与 SQL 完全独立：选了来源、配了关联，SQL 里也不会多出任何东西', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)

    // 可视化这边配好关联（有来源、有连接条件）
    expect(dialog.querySelectorAll('.cjoin__card')).toHaveLength(2)

    // 切到 SQL：编辑器是**空的**（不给默认代码），也没有任何"替用户生成"的内容
    await toSqlMode(dialog)
    const text = sqlValue(dialog)
    expect(text).toBe('')
    expect(text).not.toContain('FROM "订单明细" a')
    expect(text).not.toContain('JOIN "会员明细"')

    // 在可视化里改连接类型，也不会动到 SQL 一个字（点连线上那枚胶囊 → 关联配置弹窗里改）
    await userEvent.click(within(dialog).getByRole('tab', { name: '可视化关联' }))
    await userEvent.click(
      dialog.querySelector('[aria-label="配置 会员明细 的关联"]') as HTMLElement,
    )
    // 弹窗里那一条线**一进来就是展开的**（点胶囊就是为了配它）
    await userEvent.click(await screen.findByRole('button', { name: '关联 1 连接方式' }))
    const list = await screen.findByRole('listbox', { name: '关联 1 连接方式' })
    await userEvent.click(within(list).getByRole('option', { name: /内连接/ }))
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    await toSqlMode(dialog)
    expect(sqlValue(dialog)).toBe(text)
  })

  it('两种写法各留草稿：谁在用（当前模式）就以谁为准落地', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)

    // 在 SQL 里手写一段（这份草稿只属于用户）
    await toSqlMode(dialog)
    await userEvent.clear(within(dialog).getByLabelText('SQL'))
    await userEvent.type(
      within(dialog).getByLabelText('SQL'),
      'SELECT * FROM 订单明细 WHERE 1 = 1 -- 手写的',
    )
    // SQL 模式不跟着敲字跑（那是自己写的文本）：点「运行预览」才跑
    await userEvent.click(within(dialog).getByRole('button', { name: '运行预览' }))
    await waitFor(() => {
      const calls = mockSql.run.mock.calls
      expect(calls[calls.length - 1]?.[1]).toContain('手写的')
    })

    // 切回可视化：SQL 草稿还在（切回来就能看到）
    await userEvent.click(within(dialog).getByRole('tab', { name: '可视化关联' }))
    await toSqlMode(dialog)
    expect(sqlValue(dialog)).toContain('手写的')

    // 以 SQL 模式走完：落库的是这份草稿
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await typeName(dialog)
    await confirmImport(dialog)
    await waitFor(() => expect(mockModel.createComposite).toHaveBeenCalledTimes(1))
    expect(mockModel.createComposite.mock.calls[0][0].sql).toContain('手写的')

    // 而以可视化模式走完：落库的是现算的那段（先收起核对卡 —— 它盖在向导上面）
    mockModel.createComposite.mockClear()
    await userEvent.click(screen.getByRole('button', { name: '取消' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '上一步' })) // 回到预览与字段
    await userEvent.click(within(dialog).getByRole('button', { name: '上一步' })) // 回到配置
    await userEvent.click(within(dialog).getByRole('tab', { name: '可视化关联' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '下一步' }))
    await typeName(dialog)
    await confirmImport(dialog)
    await waitFor(() => expect(mockModel.createComposite).toHaveBeenCalledTimes(1))
    expect(mockModel.createComposite.mock.calls[0][0].sql).toContain('FROM "订单明细" a')
  })

  it('有链接、条件还没配（允许的状态）：说清事实，并且不给往下走', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    // 只选来源、**不配条件**：一条线可以只有链接、没有条件（用户："应该是允许有链接但条件未配情况啊"）
    await openSourcePicker(dialog)
    await pickSource(/^订单明细$/)
    await pickSource(/^会员明细$/)

    // 画布上直接能看出"这条关联还没设键"（虚线胶囊 + 卡片上的"未设键"）
    expect(dialog.querySelector('.cjoin__pill--empty')?.textContent).toContain('未设条件')
    expect(dialog.querySelector('.cjoin__key--empty')?.textContent).toContain('未设键')
    // 这条线没接上 → 它的列**不进产物**（B：状态收口），所以这里不该冒出"字段同名"
    expect(dialog.querySelectorAll('.cjoin__col--conflict')).toHaveLength(0)
    // 关联条件没设齐 → 生成不出可跑的 SQL → 「下一步」不给走（按钮的悬浮说明只说事实）
    expect(within(dialog).getByRole('button', { name: '下一步' })).toBeDisabled()
    const why = within(dialog).getByRole('button', { name: '下一步' }).getAttribute('title') ?? ''
    expect(why).toContain('关联条件没设好')
    // 不写"你该去点哪儿"（用户："不要告诉用户要去哪搞了"）
    expect(why).not.toContain('去')
    expect(why).not.toContain('点击')

    // 画布左上角那枚警告牌上也说一句（用户："之前还会有报错呢"）：结论 + 是哪张表
    const alert = dialog.querySelector('.jcanvas__alert') as HTMLElement
    expect(alert).not.toBeNull()
    await userEvent.click(alert)
    const tip = document.querySelector('.jcanvas__alert-tip') as HTMLElement
    // 牌子上就这一条事实（这条线没接上时，它的列根本没进产物，所以不会有"字段同名"跟着报）
    // —— 用户："现在这种情况下，为什么会先报字段的错呢？他都没有链接"
    const titles = [...tip.querySelectorAll('.jcanvas__alert-title')].map((el) => el.textContent)
    expect(titles).toEqual(['1 条连线还没设条件'])
    const items = [...tip.querySelectorAll('.jcanvas__alert-item')].map((el) => el.textContent)
    expect(items).toContain('会员明细')
    // 就地也说了这件事（卡片「未设键」那一格的悬浮说明）：它的列暂时不进产物
    // （主表那一格不写这句：主表从来没有键，它的列照旧进产物）
    const emptyKeys = [...dialog.querySelectorAll('.cjoin__key--empty')].map((el) =>
      el.getAttribute('title'),
    )
    expect(emptyKeys).toContain('这条线还没设条件，它的列暂时不进产物')
    expect(emptyKeys[0]).toBeNull()
  })

  // 画布下面那条「＋ 筛选／类型转换／派生列／去重」的工具条已经拿掉
  // （用户要在应用里再定这些东西放哪、怎么设计），于是"点按钮加片段 → 看生成的 SQL"
  // 这条路暂时没有入口。原来那四条断言拆到两层去覆盖：界面层在
  // `CompositeJoinPanel.test.tsx`（片段行的显示/改/删），SQL 层在 `lib/joinBuilder.test.ts`。

  it('顶行右侧是三个 icon only 按钮（查看 SQL / 格式化 / 运行预览，样式不变）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)

    // 可视化下：查看 SQL + 运行预览
    const viewSql = within(dialog).getByRole('button', { name: '查看 SQL' })
    expect(viewSql.textContent).toBe('') // 只有图标
    expect(viewSql).toHaveClass('btn--icon')
    const preview = within(dialog).getByRole('button', { name: '运行预览' })
    expect(preview.textContent).toBe('')
    // 平时无底色、hover 才有（btn--ghost，与查询导入工具栏一致）
    expect(preview).toHaveClass('btn--tool')

    // 查看 SQL = 弹出只读的"配置生成的 SQL"（不切模式，也不动另一条路上的文本）
    await userEvent.click(viewSql)
    const peek = await screen.findByRole('dialog', { name: '配置生成的 SQL' })
    expect(peek.querySelector('.sqlpeek__title')?.textContent).toBe('配置生成的 SQL')
    // 弹窗里是只读的 Monaco（mock 的 textarea 也能读到值）
    expect((within(peek).getByLabelText('SQL') as HTMLTextAreaElement).value).toContain(
      'FROM "订单明细" a',
    )
    // 看 SQL 开着时向导在它底下（aria-hidden），带上 hidden 看模式没被切走
    expect(
      within(dialog)
        .getByRole('tab', { name: '可视化关联', hidden: true })
        .getAttribute('aria-selected'),
    ).toBe('true')
    await userEvent.click(within(peek).getByRole('button', { name: '关闭' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '配置生成的 SQL' })).toBeNull())
  })

  it('「查看 SQL」弹窗：标题 40px + 复制/关闭 icon，复制后按钮变成对号', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })

    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: '查看 SQL' }))
    const peek = await screen.findByRole('dialog', { name: '配置生成的 SQL' })

    // 关闭按钮用"危险"那一档图标按钮（hover 红底红字，与"移除来源"的 ✕ 同一语义）
    expect(within(peek).getByRole('button', { name: '关闭' }).className).toContain(
      'iconbtn--danger',
    )

    // 复制：把生成的那段 SQL 写进剪贴板，按钮变成"已复制"
    await userEvent.click(within(peek).getByRole('button', { name: '复制 SQL' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    expect(writeText.mock.calls[0][0]).toContain('FROM "订单明细" a')
    expect(within(peek).getByRole('button', { name: '已复制' })).toBeInTheDocument()

    // Esc 关掉
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '配置生成的 SQL' })).toBeNull())
    vi.unstubAllGlobals()
  })

  it('SQL 模式下没有来源面板、也没有来源条，而补全照旧生效', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await fillConfig(dialog)

    // 可视化模式：左栏已经删掉（选来源在画布左上角那组动作里）
    expect(dialog.querySelector('.csrc')).toBeNull()

    await toSqlMode(dialog)
    // SQL 模式：面板让位给编辑器，只剩紧凑来源条；起手式没引用表，所以来源条是空的
    expect(dialog.querySelector('.csrc')).toBeNull()
    // 来源条也去掉了：手写 SQL 这条路不需要"选来源"，编辑器直接用全部宽度
    // （"这段 SQL 用到了谁"由推导出来的声明决定，见下面几个用例）

    // 关键：补全数据与面板无关，且索引**工作区里所有**数据集（手写 SQL 才打得出来）：
    // 最新的 ready 版本拿裸名，其余带 `_vN`
    await waitFor(() => {
      const names = (editorProps.current?.tables ?? []).map((t) => t.name)
      expect(names).toContain('订单明细')
      expect(names).toContain('订单明细_v1')
      expect(names).toContain('会员明细')
    })
    // 裸名 = 该数据集**最新**的 ready 版本（d1 的最新是 v2），列名跟着那个版本走；
    // 想要 v1 的列就写 `订单明细_v1`（两个名字都在补全里，列名各自对得上）
    expect(editorProps.current?.tables?.find((t) => t.name === '订单明细')?.columns).toEqual([
      '站点',
      '会员ID',
    ])
    expect(editorProps.current?.tables?.find((t) => t.name === '订单明细_v1')?.columns).toEqual([
      '站点',
      '会员ID',
    ])
    expect(editorProps.current?.dialect).toBe('duckdb')
  })

  it('右上角三个动作按钮与查询导入工具栏同一套：不能用就真禁用（而不是没样式照样能点）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    const btn = (name: string) => within(dialog).getByRole('button', { name }) as HTMLButtonElement
    const maybeBtn = (name: string) =>
      within(dialog).queryByRole('button', { name }) as HTMLButtonElement | null

    // 可视化：还没配关联 → 查看 SQL 禁用，并在 title 里说清原因
    const sqlBtn = maybeBtn('查看 SQL')
    expect(sqlBtn).not.toBeNull()
    expect(sqlBtn!.disabled).toBe(true)
    expect(sqlBtn!.title).toContain('先选数据源')
    // 样式是共享那一档（hover 浅蓝底蓝字、禁用半透明），不是各写一份
    expect(sqlBtn!.className).toContain('btn--tool')

    await fillConfig(dialog)
    await waitFor(() => expect(btn('查看 SQL').disabled).toBe(false))

    // 自定义 SQL：空 SQL 时"格式化"和"运行预览"都禁用（查询导入的"运行"也是这么判的）
    await toSqlMode(dialog)
    expect(btn('格式化').className).toContain('btn--tool')
    expect(btn('运行预览').className).toContain('btn--tool')
    expect(btn('格式化').disabled).toBe(true)
    expect(btn('运行预览').disabled).toBe(true)
    expect(btn('运行预览').title).toContain('引用数据集')

    await typeSql(dialog, 'SELECT * FROM 订单明细')
    expect(btn('格式化').disabled).toBe(false)
    expect(btn('运行预览').disabled).toBe(false)
  })

  it('SQL 模式：不用选来源，声明由 SQL 推出来（一张表也能进下一步）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await toSqlMode(dialog)

    // 起手式没引用任何表：下一步是灰的；预览区就一句「待运行预览」
    expect(within(dialog).getByRole('button', { name: '下一步' })).toBeDisabled()
    expect(
      within(dialog.querySelector('.cwork__output') as HTMLElement).getByText('待运行预览'),
    ).toBeInTheDocument()

    // 引用一张表 → 就能进下一步（"至少两个来源"是可视化那条路的约束）
    await typeSql(dialog, 'SELECT store_id FROM 订单明细')
    await userEvent.click(within(dialog).getByRole('button', { name: '运行预览' }))
    await waitFor(() => expect(mockSql.run).toHaveBeenCalled())
    expect(within(dialog).getByRole('button', { name: '下一步' })).toBeEnabled()

    // 两张表也按"在 SQL 里出现的顺序"声明
    await typeSql(dialog, 'SELECT * FROM 会员明细 JOIN 订单明细 ON 1=1')
    await userEvent.click(within(dialog).getByRole('button', { name: '运行预览' }))
    await waitFor(() => {
      const last = mockSql.run.mock.calls[mockSql.run.mock.calls.length - 1]!
      expect(last[0]).toEqual(['w1', 'v2'])
      expect(last[3]).toEqual(['会员明细', '订单明细'])
    })
  })

  it('SQL 模式：不用先选来源就能预览（声明的来源由 SQL 推出来）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await toSqlMode(dialog)
    await typeSql(dialog, 'SELECT * FROM 订单明细')
    await userEvent.click(within(dialog).getByRole('button', { name: '运行预览' }))

    await waitFor(() => expect(mockSql.run).toHaveBeenCalled())
    const last = mockSql.run.mock.calls[mockSql.run.mock.calls.length - 1]!
    const [versionIds, sqlText, , runAliases] = last
    expect(versionIds).toEqual(['v2']) // 裸名 = 该数据集最新的 ready 版本
    expect(sqlText).toBe('SELECT * FROM 订单明细')
    expect(runAliases).toEqual(['订单明细']) // 视图名就用用户敲的名字
  })

  it('预览与输出字段按模式隔离：SQL 的产物不会出现在可视化那一屏上', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    const previewTable = () => dialog.querySelector('.cwork__preview-table')
    const fieldNames = () => outputNames(dialog)

    // 自定义 SQL 跑一次预览：产物（站点/城市）出现在预览与输出字段里
    await toSqlMode(dialog)
    await typeSql(dialog, 'SELECT * FROM 订单明细')
    await userEvent.click(within(dialog).getByRole('button', { name: '运行预览' }))
    await waitFor(() => expect(previewTable()).not.toBeNull())
    await waitFor(() => expect(fieldNames()).toEqual(['站点', '会员ID', '城市']))

    // 切回可视化（一个来源都没选、关联也没配）：**不能**继续显示 SQL 的结果
    await userEvent.click(within(dialog).getByRole('tab', { name: '可视化关联' }))
    await waitFor(() => expect(previewTable()).toBeNull())
    expect(fieldNames()).toEqual([])

    // 再切回自定义 SQL：SQL 那份产物原样还在（两条路的草稿互不写入）
    await toSqlMode(dialog)
    await waitFor(() => expect(previewTable()).not.toBeNull())
    expect(fieldNames()).toEqual(['站点', '会员ID', '城市'])
  })

  it('SQL 模式那一屏右列也是只读的（改名/勾选只在卡片的字段列表上，而 SQL 模式没有卡片）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await toSqlMode(dialog)
    await typeSql(dialog, 'SELECT * FROM 订单明细')
    await userEvent.click(within(dialog).getByRole('button', { name: '运行预览' }))
    await waitFor(() => expect(outputNames(dialog)).toEqual(['站点', '会员ID', '城市']))

    // 没有勾、也没有输入框：这一列只是"产物长什么样"的清单
    const panel = dialog.querySelector('.cof') as HTMLElement
    expect(panel.querySelectorAll('input')).toHaveLength(0)
    // SQL 那一支的作者面是 SQL 正文自己（要改名就写 `AS 名字`），这一列不再给第二个入口
    expect(panel.querySelectorAll('thead th')).toHaveLength(2)
  })

  it('自定义 SQL 里 `select *`：来源靠"声明的字段"兜底标出来（算出来的列照旧留 —）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await toSqlMode(dialog)

    // 兜底只在"扫描扫不出来"时起作用（真扫描对列级引用才给结果）：这里让扫描什么都不给
    mockModel.outputOrigins.mockResolvedValue([] as never)
    const originCells = () =>
      Array.from(dialog.querySelectorAll('.ofields__origin')).map((el) => el.textContent)

    await typeSql(dialog, 'select * from "订单明细"')
    await showPreview(dialog)
    // 纯星号投影：每一列都原样来自那份数据 → 唯一命中就标出来（不再整列「—」）
    await waitFor(() => expect(originCells()).toEqual(['订单明细', '订单明细', '—']))
    expect(dialog.querySelector('.ofields__none')).not.toBeNull()

    // 不是纯星号（有列级引用/表达式）就不兜底：那些列是算出来的，不猜来源
    await typeSql(dialog, 'select 站点 || 城市 as 站点 from "订单明细"')
    await showPreview(dialog)
    await waitFor(() => expect(originCells()).toEqual(['—', '—', '—']))
  })

  it('SQL 模式：`名字_v1` 精确指定版本；对不上的表名如实报出来且不跑', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await toSqlMode(dialog)

    await typeSql(dialog, 'SELECT * FROM 订单明细_v1')
    await userEvent.click(within(dialog).getByRole('button', { name: '运行预览' }))
    await waitFor(() => expect(mockSql.run).toHaveBeenCalled())
    expect(mockSql.run.mock.calls[mockSql.run.mock.calls.length - 1]![0]).toEqual(['v1'])

    mockSql.run.mockClear()
    await typeSql(dialog, 'SELECT * FROM 不存在的表')
    await userEvent.click(within(dialog).getByRole('button', { name: '运行预览' }))
    expect(
      await screen.findByText(/「不存在的表」对不上任何一个数据集\/版本的名字/),
    ).toBeInTheDocument()
    expect(mockSql.run).not.toHaveBeenCalled()
  })

  it('SQL 模式：补全索引工作区里**所有**数据集（一个来源都没选也在）', async () => {
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    await toSqlMode(dialog)
    await waitFor(() => expect(editorProps.current?.tables?.length ?? 0).toBeGreaterThan(0))
    const names = (editorProps.current?.tables ?? []).map((t) => t.name)
    expect(names).toContain('订单明细') // d1 的最新 ready 版本（v2）拿裸名
    expect(names).toContain('订单明细_v1')
    expect(names).toContain('会员明细')
  })

  it('读取数据集失败时如实说一句（不是静默空清单）——事实收进画布那枚警告牌', async () => {
    mockDataset.listAll.mockRejectedValue(new Error('db locked'))
    renderWizard()
    const dialog = await screen.findByRole('dialog', { name: '新建数据集' })
    // 左栏删掉之后：一份来源都没加载进来时，画布空态那句话就是它（不是静默的"还没有数据源"）
    await waitFor(() =>
      expect(dialog.querySelector('.empty-hint')?.textContent).toContain(
        '读取数据集失败：db locked',
      ),
    )
  })
})
