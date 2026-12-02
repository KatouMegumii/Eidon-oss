import { useCallback, useMemo, useRef, useState } from 'react'
import { Copy, FunnelPlus, Plus, Save, SquareFunction, Trash2, X } from 'lucide-react'
import { Select } from '../../components/controls/Select'
import { DialogLayer } from '../../components/modals/DialogLayer'
import {
  FILTER_OPS,
  buildSql,
  type FieldRules,
  type FilterOp,
  type Fragment,
  type JoinMap,
} from '../../lib/joinBuilder'
import {
  FIELD_CATEGORY_LABELS,
  SQL_HANDWRITTEN,
  fieldCategoryOf,
  formatRefs,
  isFieldFragment,
  splitFieldRef,
  summarizeField,
  summarizeFilter,
} from '../../lib/fragmentSources'
import { sqlDerivedColumns } from '../../lib/sqlSources'
import { formatSqlText } from '../../lib/sqlFormat'
import { ConfirmDialog } from '../../components/modals/ConfirmDialog'
import { GeneratedSqlDialog } from './GeneratedSqlDialog'
import { FieldEditCard } from './FieldEditCard'
import { Button } from '../../components/controls/Button'
import { IconButton } from '../../components/controls/IconButton'

/**
 * 「筛选」与「新建字段」两个列表弹窗（可视化关联那一格页头里的两枚按钮）。
 *
 * **改的是草稿，点「保存」才写回去**（用户："右上角的关闭，不要保存本次新建未保存的内容，
 * 然后点了保存才是真正的保存"）：
 * - 进去拿的是当前定义的一份副本；新建 / 改 / 删都只动这份副本；
 * - 底部三枚 icon only：**新建**（不给默认值，等你填）、**清除所有**（点了先弹一次确认）、**保存**，靠右对齐；
 * - 「保存」先校验：有没填完的行就**抖一下那几行**并提示，不写回去；
 * - `✕ / Esc / 点遮罩` = 放弃这次改动（一个字符都不写回）。
 *
 * 为什么是弹窗而不是画布下面那条常驻工具条：这两样都是**定义的一部分**，但配关联时大多时候
 * 不需要盯着它们；常驻会把画布挤小，而"现在配了几条"又看不清。弹窗给的是「一眼看全 + 就地
 * 增删改」，画布那一格留给关联本身。
 *
 * 与「查看 SQL」同一个框：同宽、同样的最长高度（见 css 里那对 token），但**高度跟着内容走**
 * ——只有一条筛选时不该撑出一个空框。
 *
 * 「来源」这一列两条路共用：可视化建的字段显示引用到的来源字段（`订单明细.金额`），手写 SQL
 * 里的派生列显示 `SQL 手写`（口径见 `lib/fragmentSources.ts`）。
 */

export type FragmentListKind = 'filter' | 'field'

/** 一份数据源在弹窗里要露出来的东西（别名、给人看的名字、它的字段）。 */
export interface DialogSource {
  alias: string
  datasetName: string
  columns: string[]
  /** 列名 → 类型；给编辑卡把"算不了的"置灰用（读不到就没有这一项 ⇒ 什么都不拦）。 */
  dtypes?: Record<string, string>
}

/** 下拉里的分组标题：别名就是它在 SQL 里的表名，改过名就把数据集名放在括号里。 */
function groupLabel(source: DialogSource): string {
  return source.alias === source.datasetName
    ? source.alias
    : `${source.alias}（${source.datasetName}）`
}

export function FragmentListDialog({
  kind,
  fragments,
  sources,
  sql,
  joins,
  rules,
  onChange,
  onClose,
}: {
  kind: FragmentListKind
  /** 当前定义里的全部片段（弹窗只挑自己那一类显示，改完整个数组传回去）。 */
  fragments: Fragment[]
  /** 数据源（顺序 = 关联顺序）：下拉按**数据源分组**列字段，`a."列"` 也靠它归一成 `别名.列`。 */
  sources: DialogSource[]
  /** 自定义 SQL 草稿：用来列出手写的派生列（空串就没有这一块）。 */
  sql: string
  /** 这份关联的线与选字段规则：清单要显示"这一列的生成 SQL"，就得按同一套输入算一遍。 */
  joins: JoinMap
  rules?: FieldRules
  onChange: (fragments: Fragment[]) => void
  onClose: () => void
}) {
  const isFilter = kind === 'filter'
  /**
   * 这一页的**草稿**：只装本类别（筛选 / 新建字段）的片段，保存时按原位合并回去。
   *
   * 按原位合并（而不是"本类别的排到最后"）是为了不改派生列在 SELECT 里的相对顺序——
   * 那个顺序就是产物列的顺序。
   */
  const [draft, setDraft] = useState<Fragment[]>(() => pickKind(fragments, kind))
  /**
   * 展开编辑的下标。
   *
   * 筛选还是**就地展开**（一行控件就够）；新建字段改成**点开一张编辑卡**（用户："外面只展示了，
   * 因为都在第二个弹窗里选择和命名"）——四档的参数形状差太多，塞进一行必然挤成一团。
   */
  const [openAt, setOpenAt] = useState<number | null>(null)
  /** 字段档：正在编辑卡里改的那一条（`null` = 卡片关着）。 */
  const [editAt, setEditAt] = useState<number | null>(null)
  /** 打开卡片那一刻的那一条：✕ / 点遮罩时用它**退回原样**（那就是"放弃这一条这次的改动"）。 */
  const editSnapshot = useRef<Fragment | null>(null)
  /** 刚建出来的那一条：展开并聚焦，少一次点击。 */
  const [focusAt, setFocusAt] = useState<number | null>(null)
  /** 保存时发现没填完的行：抖一下 + 说一句（`tick` 用来重放动画）。 */
  const [shake, setShake] = useState<{ rows: number[]; tick: number }>({ rows: [], tick: 0 })
  const [saveHint, setSaveHint] = useState<string | null>(null)
  /** 正在"看 SQL"的那一行（`null` = 小窗关着）：只读、可选中可复制。 */
  const [peek, setPeek] = useState<{ title: string; sql: string } | null>(null)
  /** 点垃圾桶之后的那张二次确认卡（一次点掉一把东西，总该问一声）。 */
  const [confirmClear, setConfirmClear] = useState(false)
  /** 「有改动没保存就要关窗」的那张卡（与关联弹窗同一套：保存 / 不保存 / 取消）。 */
  const [askSave, setAskSave] = useState(false)
  const hasSql = sql.trim() !== ''

  const dirty = JSON.stringify(draft) !== JSON.stringify(pickKind(fragments, kind))

  /** ✕ / 点遮罩：放弃**这一条**这次的改动（列表整体的改动不受影响）。 */
  const cancelCard = useCallback(() => {
    const snapshot = editSnapshot.current
    if (editAt !== null && snapshot) {
      setDraft((prev) => prev.map((f, i) => (i === editAt ? snapshot : f)))
      setSaveHint(null)
    }
    editSnapshot.current = null
    setEditAt(null)
  }, [editAt])

  /**
   * 关掉这个弹窗。**有改动没保存就先问一句**——与关联弹窗（`TableRelationDialog`）同一套：
   * 「保存」= 写回并关掉、「不保存」= 直接丢掉关掉、「取消」= 回去接着改。
   *
   * 用户点「新建筛选 / 新建字段」是一口气填好几行的活，✕ / Esc 一按就悄悄丢掉是最容易让人
   * 白干的一种丢数据方式（这条原来只有关联弹窗有，列表弹窗没有）。
   */
  const requestClose = useCallback(() => {
    if (dirty) {
      setAskSave(true)
      return
    }
    onClose()
  }, [dirty, onClose])

  // 行下标 = 它在**草稿**里的位置
  const rows = draft.map((fragment, index) => ({ fragment, index }))

  /**
   * 草稿里每一列**生成的 SQL 表达式**（用户："外面这里写生成的 sql 语句吧"）。
   *
   * 用的是向导那一份 `buildSql`、喂的是**草稿**（`mergeKind` 出来就是"保存之后的那份定义"）——
   * 所以清单里显示的就是真会生成、真会跑的那一句：改完参数还没点保存，这一句也已经跟着变了。
   */
  const exprByColumn = useMemo(
    () => buildSql(sources, joins, mergeKind(fragments, draft, kind), rules ?? {}).exprByColumn,
    [sources, joins, fragments, draft, kind, rules],
  )

  const replace = (index: number, next: Fragment) => {
    setDraft((prev) => prev.map((f, i) => (i === index ? next : f)))
    setSaveHint(null)
  }
  const remove = (index: number) => {
    setDraft((prev) => prev.filter((_, i) => i !== index))
    if (openAt === index) setOpenAt(null)
    else if (openAt !== null && openAt > index) setOpenAt(openAt - 1)
    if (editAt === index) setEditAt(null)
    else if (editAt !== null && editAt > index) {
      // 卡片还开着，只是下标往前挪了一格：快照跟着换成"现在这一条"，否则 ✕ 会退回错的那条
      const at = editAt - 1
      editSnapshot.current = draft[at] ?? null
      setEditAt(at)
    }
  }

  /** 开编辑卡：先把这一刻的样子记下来（✕ 要退回到这儿）。 */
  const openCard = (index: number) => {
    editSnapshot.current = draft[index] ?? null
    setEditAt(index)
  }

  /**
   * 新建：**不给默认值**（用户点名）。
   *
   * 以前默认帮你选第一个字段 / `等于` / `INTEGER`，看着省事，实际是"替你做了一个你没做的决定"
   * ——保存下来就是一条你没看过的筛选。现在开一条空的、当场展开，填完才能保存。
   */
  const append = (fragment: Fragment) => {
    setDraft((prev) => [...prev, fragment])
    // 字段档：开编辑卡（参数在那里填）；筛选档：就地展开
    if (fragment.kind === 'filter') {
      setOpenAt(draft.length)
      setFocusAt(draft.length)
    } else {
      // 新开的那条：快照 = 它自己（刚建出来还没填，✕ 就是"把这条空行退回原样"）
      editSnapshot.current = fragment
      setEditAt(draft.length)
    }
    setSaveHint(null)
  }

  /**
   * 清掉这一页的草稿（用户："加个二次确认吧"）。
   *
   * 它**不是**不可逆的破坏：写回定义还得点「保存」，不保存就关窗等于这次改动作废。
   * 但仍要问一声——垃圾桶紧挨着「保存」，一次点掉一把东西、点错了还得一条条重新加回来，
   * 而这一下问的成本只有一次点击。卡上也就**照实说**这一步只清草稿（不吓人，也不含糊）。
   */
  /**
   * 清掉这一页的片段：**确认即写回**（用户："点确认后不需要再点保存了，这个页面里所有的
   * （新建筛选、新建字段、新建链接条件）如果确认清除了，自动触发保存"）。
   *
   * 所以它走的就是 `save` 那条路（`mergeKind` + 关窗）：清空之后的草稿必然没有"没填完的行"，
   * 不会卡在校验上。
   */
  const clearAll = () => {
    // 关卡片交给 `ConfirmDialog` 的 `onClose`（它确认后会自己调）
    onChange(mergeKind(fragments, [], kind))
    onClose()
  }

  /** 没填完的行（保存时会被抖出来）：筛选缺字段/值，改类型缺字段，公式缺名字/表达式。 */
  const incompleteRows = (list: Fragment[]): number[] =>
    list
      .map((fragment, index) => ({ fragment, index }))
      .filter(({ fragment }) =>
        isFieldFragment(fragment)
          ? summarizeField(fragment, sources).incomplete
          : summarizeFilter(fragment as Extract<Fragment, { kind: 'filter' }>).incomplete,
      )
      .map(({ index }) => index)

  /**
   * 保存：先校验，再写回去并关掉。
   *
   * 校验失败的表现是"抖一下那几行 + 一句提示 + 把第一条展开"，而不是弹个错误框——
   * 用户要的是"提示用户要去填"，那就在**要填的那一行**上说。
   */
  const save = () => {
    const bad = incompleteRows(draft)
    if (bad.length > 0) {
      setShake((prev) => ({ rows: bad, tick: prev.tick + 1 }))
      setSaveHint(`还有 ${bad.length} 条没填完，补齐才能保存`)
      if (isFilter) {
        setOpenAt(bad[0])
        setFocusAt(bad[0])
      } else {
        // 卡片是**重开**的：快照取当下这一条（✕ 之后停在"没填完"的样子，不会凭空变）
        editSnapshot.current = draft[bad[0]] ?? null
        setEditAt(bad[0])
      }
      return
    }
    onChange(mergeKind(fragments, draft, kind))
    onClose()
  }

  /** 一行当前选的是哪张表：从字段引用反推（字段是那张表的，两者永远一致）。 */
  const tableOfRow = (fragment: Fragment): string => {
    if (fragment.kind !== 'filter' && fragment.kind !== 'cast') return firstTable
    const { table } = splitFieldRef(fragment.field.trim())
    if (table && sources.some((s) => s.alias === table)) return table
    return firstTable
  }
  /**
   * 换表：字段**清空、等用户选**（用户："空着等选"）。
   *
   * 原来会替你落到那张表的第一个字段上——那是个用户没做过的决定（而且很可能是文本列，
   * 接着就出现"文本列上求和"这种必然报错的状态）。清空之后这一条算"没填完"，保存会被拦。
   */
  const switchTable = (index: number, fragment: Fragment, table: string) => {
    if (fragment.kind !== 'filter' && fragment.kind !== 'cast') return
    replace(index, { ...fragment, field: table === '' ? '' : `${table}.` })
  }

  const sqlFields = isFilter || !hasSql ? [] : sqlDerivedColumns(sql)
  // 字段下拉：**按数据源分组**（用户："它里面选字段，他应该需要能展示数据源的字段供选择"）。
  // 选项只写列名，表是谁由分组标题交代——两处都写一遍会挤成 `订单明细.金额` 那种内部写法。
  /**
   * **表**下拉：这次关联里的每一份数据源一个选项。
   *
   * 为什么要有它（而不是只靠字段下拉里的分组标题）：用户看图问过两次——"这里是不是应该要支持
   * 配置是哪个表的字段""现在还是不能选字段来自哪个表啊，你默认只筛选主表，但是后面 join 的表
   * 也要可以选"。光把表名塞在字段选项的定语里，等于要用户先读一遍才发现"原来能选别的表"；
   * 明确摆一个"这张字段来自哪张表"的下拉，才是能**选**。
   */
  const tableOptions = sources.map((source) => ({
    value: source.alias,
    label: groupLabel(source),
  }))
  /** 某张表的字段（`别名.列` → 只写列名；表已经在左边那个下拉里了）。 */
  const fieldsOfTable = (table: string) => {
    const source = sources.find((s) => s.alias === table)
    return (source?.columns ?? []).map((column) => ({
      value: `${table}.${column}`,
      label: column,
    }))
  }
  const firstTable = sources[0]?.alias ?? ''
  const allFields = sources.flatMap((source) => source.columns.map((c) => `${source.alias}.${c}`))

  const title = isFilter ? '筛选' : '新建字段'

  return (
    // Esc / 点遮罩与 ✕ 同一套（`requestClose`）。上面再开着编辑卡 / 确认卡 / 看 SQL 时，
    // Esc 与点遮罩只归最上面那层（编辑卡的 Esc == 它的 ✕），不会顺手把整个弹窗关掉丢改动。
    <DialogLayer
      overlayClassName="dlg-overlay"
      className="flist"
      onClose={requestClose}
      ariaLabel={title}
    >
      <div className="flist__head">
        {isFilter ? (
          <FunnelPlus size={14} aria-hidden="true" />
        ) : (
          <SquareFunction size={14} aria-hidden="true" />
        )}
        <span className="flist__title">{title}</span>
        {rows.length > 0 && (
          <span className="flist__count">
            {rows.length}
            {isFilter ? ' 条' : ' 个'}
          </span>
        )}
        <span className="phead__spacer" />
        <IconButton variant="danger" label="关闭" title="关闭" onClick={requestClose}>
          <X size={13} />
        </IconButton>
      </div>

      <div className="flist__body">
        {/* 空态就一句话（用户："提示词也简单一点，分别就只展示暂无筛选条件、暂无新建字段"）；
              能做什么由下面两个按钮自己说。 */}
        {rows.length === 0 && (
          <p className="flist__empty">{isFilter ? '暂无筛选条件' : '暂无新建字段'}</p>
        )}

        {rows.length > 0 && (
          <ul className="flist__list">
            {rows.map(({ fragment, index }) => {
              const open = openAt === index
              const summary = isFieldFragment(fragment) ? summarizeField(fragment, sources) : null
              const filter = fragment.kind === 'filter' ? summarizeFilter(fragment) : null
              const label = summary?.title ?? filter?.field ?? ''
              // 无障碍名字用完整引用（`别名.列`）：名称列只写列名，两张表有同名列时会撞名
              const ref = summary?.ref ?? filter?.ref ?? ''
              // 这一行的**生成 SQL**（字段档才有：显示在名字后面，点开是只读小窗）
              const rowSql = fieldExpr(fragment, exprByColumn)
              return (
                <li
                  // 抖动重放：把 `tick` 揉进 key，重挂一次才会重新播动画
                  // （只加 class 的话第二次保存就没动静了，用户会以为按钮坏了）
                  key={shake.rows.includes(index) ? `${index}-${shake.tick}` : index}
                  className={`flist__row${open ? ' flist__row--open' : ''}${
                    shake.rows.includes(index) ? ' flist__row--shake' : ''
                  }`}
                >
                  <div
                    // 字段档整行都是"点开配置"的入口（只有按钮和那句 SQL 例外），所以整行都给
                    // 手型光标——用户："有些区域没有功能，比如来源那里，也没有显示那种可点的鼠标，
                    // 会让用户以为不能点击的"
                    className={`flist__row-head${
                      isFieldFragment(fragment) ? ' flist__row-head--click' : ''
                    }`}
                    onClick={(e) => {
                      // 落在按钮上的交给按钮自己（它们都是并排的真按钮）；点空白处 / 来源那一列
                      // 仍然当"整行"处理——这一层只是鼠标上的方便，键盘走 `flist__row-main`
                      if (!isFieldFragment(fragment)) return
                      if ((e.target as HTMLElement).closest('button')) return
                      openCard(index)
                    }}
                  >
                    <button
                      type="button"
                      className={`flist__row-main${
                        // 字段档那一行的"伸缩位"留给后面那句 SQL（见 `.flist__sql`）：
                        // 徽章 + 名字按内容占位就好，被压扁的应该是 SQL 那一段
                        isFieldFragment(fragment) ? ' flist__row-main--tight' : ''
                      }`}
                      aria-expanded={isFieldFragment(fragment) ? editAt === index : open}
                      aria-label={`${
                        isFieldFragment(fragment) ? '编辑' : open ? '收起' : '展开编辑'
                      } ${ref}`}
                      title={isFieldFragment(fragment) ? '编辑' : open ? '收起' : '展开编辑'}
                      onClick={() => {
                        // 字段档：点开编辑卡（参数在卡里选/填）；筛选档：就地展开
                        if (isFieldFragment(fragment)) openCard(index)
                        else setOpenAt(open ? null : index)
                      }}
                    >
                      <span className="flist__kind">
                        {fragment.kind === 'filter'
                          ? '筛选'
                          : FIELD_CATEGORY_LABELS[fieldCategoryOf(fragment)]}
                      </span>
                      <span
                        className={`flist__name${summary?.incomplete ? ' flist__name--missing' : ''}`}
                        title={filter?.ref || summary?.title || ''}
                      >
                        {label}
                      </span>
                      {/* 字段档那一行显示的是**这一列的生成 SQL**（用户："外面这里写生成的 sql 语句吧"）；
                            还没填完 / 找不到表达式的行仍旧写人话摘要，别把"没配好"说成配好了。 */}
                      {summary && !rowSql && (
                        <span className="flist__detail" title={summary.detail}>
                          {summary.detail}
                        </span>
                      )}
                      {filter && (
                        <>
                          <span className="flist__detail">{filter.opLabel}</span>
                          {filter.needsValue && filter.value !== '' && (
                            <span className="flist__value" title={filter.value}>
                              {filter.value}
                            </span>
                          )}
                        </>
                      )}
                    </button>
                    {/* 这一列的生成 SQL：点开就是那段只读的小窗（可选中可复制） */}
                    {rowSql !== '' && (
                      <button
                        type="button"
                        className="flist__sql"
                        aria-label={`查看 ${label} 的 SQL`}
                        title="查看 SQL"
                        // 那个窗口里默认就是**排好版**的（用户："字段的 sql 展示的 monaco，默认格式化"）：
                        // 一行长 SQL 在 640px 的框里只看得到前半句
                        onClick={() => setPeek({ title: label, sql: formatSqlText(rowSql) })}
                      >
                        {rowSql}
                      </button>
                    )}
                    {/* 「来源」= 这一列从哪来：筛选/改类型回答"哪张表"，公式回答"引用到哪些列" */}
                    <span
                      className="flist__origin"
                      title={summary ? formatRefs(summary.refs) : filter?.ref || ''}
                    >
                      <span className="flist__origin-label">来源</span>
                      <span className="flist__origin-value">
                        {summary ? summary.origin : (filter?.origin ?? '')}
                      </span>
                    </span>
                    <div className="flist__row-actions">
                      {/* 字段档不再另给「编辑」图标：整行本身就是那个按钮（`flist__row-main`），
                            两个同名的「编辑 X」会撞无障碍名字，多一枚图标也只是噪声。 */}
                      <IconButton
                        label={`复制 ${ref}`}
                        title="复制"
                        onClick={() => {
                          const copy = { ...fragment } as Fragment
                          setDraft((prev) => [
                            ...prev.slice(0, index + 1),
                            copy,
                            ...prev.slice(index + 1),
                          ])
                        }}
                      >
                        <Copy size={12} />
                      </IconButton>
                      <IconButton
                        variant="danger"
                        className="flist__remove"
                        label={`移除 ${ref}`}
                        title="移除"
                        onClick={() => remove(index)}
                      >
                        <Trash2 size={12} />
                      </IconButton>
                    </div>
                  </div>

                  {open && !isFieldFragment(fragment) && (
                    <div className="flist__form">
                      {fragment.kind === 'filter' && (
                        <>
                          <Select
                            value={tableOfRow(fragment)}
                            options={tableOptions}
                            onChange={(v) => switchTable(index, fragment, v)}
                            ariaLabel="筛选字段来自哪张表"
                            title="这条筛选针对哪张表"
                            size="sm"
                          />
                          <Select
                            value={fragment.field}
                            options={fieldsOfTable(tableOfRow(fragment))}
                            onChange={(v) => replace(index, { ...fragment, field: v })}
                            ariaLabel="筛选字段"
                            placeholder="选字段"
                            size="sm"
                            searchable
                          />
                          <Select
                            value={fragment.op}
                            options={FILTER_OPS.map((o) => ({ value: o.value, label: o.label }))}
                            onChange={(v) => replace(index, { ...fragment, op: v as FilterOp })}
                            ariaLabel="筛选条件"
                            size="sm"
                          />
                          {filter?.needsValue !== false ? (
                            <input
                              className="flist__input"
                              value={fragment.value}
                              aria-label="筛选值"
                              placeholder="值"
                              spellCheck={false}
                              autoFocus={focusAt === index}
                              onChange={(e) =>
                                replace(index, { ...fragment, value: e.target.value })
                              }
                            />
                          ) : (
                            <span className="flist__hint">这个运算符不用填值</span>
                          )}
                          {allFields.length === 0 && (
                            <span className="flist__hint">数据源的字段还没读出来</span>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}

        {sqlFields.length > 0 && (
          <div className="flist__group">
            <p className="flist__group-title">
              自定义 SQL 手写的派生列（{sqlFields.length}）
              <span className="flist__group-note">切到「自定义 SQL」时生效，这里只读</span>
            </p>
            <ul className="flist__list">
              {sqlFields.map((item) => (
                <li key={item.name} className="flist__row flist__row--readonly">
                  <div className="flist__row-head">
                    <span className="flist__row-main">
                      <span className="flist__kind flist__kind--sql">SQL</span>
                      <span className="flist__name">{item.name}</span>
                      <span className="flist__detail" title={item.expression}>
                        = {item.expression}
                      </span>
                      <span className="flist__origin" title={SQL_HANDWRITTEN}>
                        <span className="flist__origin-label">来源</span>
                        <span className="flist__origin-value">{SQL_HANDWRITTEN}</span>
                      </span>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* 字段档的编辑卡（二级弹窗）：大类 / 名字 / 该档参数都在这里 */}
      {editAt !== null && isFieldFragment(draft[editAt]) && (
        <FieldEditCard
          fragment={draft[editAt]}
          sources={sources}
          onChange={(next) => replace(editAt, next)}
          onSave={() => setEditAt(null)}
          onCancel={cancelCard}
        />
      )}

      {/* 底部三枚 icon only，**靠右对齐**：新建 / 清除所有 / 保存。
            「保存」才是真正的保存；✕ / Esc / 点遮罩都是放弃这次改动。
            「清除所有」那一枚是例外：它自己先问一句，**确认之后直接写回**（见 `clearAll`）。 */}
      <div className="flist__foot">
        {saveHint && <span className="flist__error">{saveHint}</span>}
        {!saveHint && dirty && <span className="flist__dirty">未保存</span>}
        <span className="phead__spacer" />
        <Button
          type="button"
          variant="tool"
          iconOnly
          aria-label={isFilter ? '新建筛选' : '新建字段'}
          title={isFilter ? '新建筛选' : '新建字段'}
          onClick={() =>
            append(
              isFilter
                ? { kind: 'filter', field: '', op: '=', value: '' }
                : // 新建字段：开一条空的「计算」——参数（来源表/字段/计算方式）都在编辑卡里当场选。
                  // 两处**不给默认**：计算方式不预选（默认替你选一枚，碰上文本列就是 `SUM(文本)`，
                  // 必然报错）；来源表与字段都空着等选（不替你落到第一个表/第一个列上）。
                  // **名字给自动编号**（`未命名字段1/2/3…`，只在撞名时拦）——设计稿里就是这么定的。
                  {
                    kind: 'agg',
                    table: '',
                    field: '',
                    window: true,
                    name: nextFieldName(draft),
                  },
            )
          }
        >
          <Plus size={14} />
        </Button>
        <Button
          type="button"
          variant="tool"
          iconOnly
          className="flist__clear"
          aria-label="清除所有"
          title={isFilter ? '清除所有筛选' : '清除所有新建字段'}
          disabled={draft.length === 0}
          onClick={() => setConfirmClear(true)}
        >
          <Trash2 size={14} />
        </Button>
        <Button
          type="button"
          variant="tool"
          iconOnly
          className={dirty ? 'flist__save--on' : ''}
          aria-label="保存"
          title={dirty ? '保存（写回定义）' : '保存'}
          onClick={save}
        >
          <Save size={14} />
        </Button>
      </div>
      {/**
       * 「清除所有 X」的二次确认 —— 换成共享的 `ConfirmDialog`（与关联弹窗那两张、以及
       * 复合向导里"还没保存"那张**同一张卡**）。原来这两张卡是逐字同构的手写实现，
       * 换上之后标题行会多一枚橙色警示三角（其余卡都有），并白拿 Esc。
       */}
      {/* 「看这一列的 SQL」：同一个 `GeneratedSqlDialog`（只读 Monaco + 复制 + Esc），
          只是尺寸那档跟着内容走 */}
      {peek && (
        <GeneratedSqlDialog
          title={peek.title}
          sql={peek.sql}
          expression
          onClose={() => setPeek(null)}
        />
      )}

      {askSave && (
        <ConfirmDialog
          title="还没保存"
          message="这一页的改动还没保存。"
          confirmLabel="保存"
          extraAction={{ label: '不保存', onClick: onClose }}
          onClose={() => setAskSave(false)}
          onConfirm={save}
        />
      )}

      {confirmClear && (
        <ConfirmDialog
          title={isFilter ? '清除所有筛选' : '清除所有新建字段'}
          message={
            isFilter
              ? `是否确认清除 ${draft.length} 条筛选？`
              : `是否确认清除 ${draft.length} 个新建字段？`
          }
          confirmLabel="清除"
          danger
          onClose={() => setConfirmClear(false)}
          onConfirm={clearAll}
        />
      )}
    </DialogLayer>
  )
}

/** 只挑出这一类别（筛选 / 新建字段）的片段。 */
function pickKind(fragments: Fragment[], kind: FragmentListKind): Fragment[] {
  return fragments.filter((f) => (kind === 'filter' ? f.kind === 'filter' : isFieldFragment(f)))
}

/**
 * 把草稿写回整个片段数组：**本类别的按原位替换**（删掉的直接消失），新建的追加在后面；
 * 另一类别的片段原样留在原位。
 *
 * 为什么按原位：派生列在 SELECT 里的顺序 = 片段在数组里的顺序 = 产物的列顺序，
 * 保存一次不该把列的顺序搅乱。
 */
/**
 * 这一行对应的**生成 SQL 表达式**。
 *
 * 按片段产出的列名去 `exprByColumn` 里取（`buildSql` 记下来的那一句）；改类型取的是**它所转的那一列**，
 * 而且只认真的套上了 `CAST(...)` 的那种——同名列被别的来源先占掉时，取回来的会是那一列自己的写法，
 * 那就不该冒充"改类型的结果"。取不到就返回空串，调用方退回人话摘要。
 */
function fieldExpr(fragment: Fragment, exprs: Record<string, string>): string {
  if (!isFieldFragment(fragment)) return ''
  const name =
    fragment.kind === 'cast' ? splitFieldRef(fragment.field.trim()).column : fragment.name.trim()
  if (name === '') return ''
  const expr = exprs[name] ?? ''
  if (fragment.kind === 'cast' && !expr.startsWith('CAST(')) return ''
  return expr
}

/**
 * 新字段的默认名字：`未命名字段1` / `未命名字段2`…（设计稿定的；**只在撞名时拦**）。
 *
 * 只挑一个还没被占用的序号，不覆盖用户改过的名字。
 */
function nextFieldName(draft: Fragment[]): string {
  const taken = new Set(
    draft.filter((f) => 'name' in f).map((f) => (f as { name: string }).name.trim()),
  )
  let n = 1
  while (taken.has(`未命名字段${n}`)) n += 1
  return `未命名字段${n}`
}

function mergeKind(fragments: Fragment[], draft: Fragment[], kind: FragmentListKind): Fragment[] {
  const mine =
    kind === 'filter' ? (f: Fragment) => f.kind === 'filter' : (f: Fragment) => isFieldFragment(f)
  const out: Fragment[] = []
  let taken = 0
  for (const fragment of fragments) {
    if (!mine(fragment)) {
      out.push(fragment)
      continue
    }
    if (taken < draft.length) out.push(draft[taken])
    taken += 1
  }
  for (let i = taken; i < draft.length; i += 1) out.push(draft[i])
  return out
}
