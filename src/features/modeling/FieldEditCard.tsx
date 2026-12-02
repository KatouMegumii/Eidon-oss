import { Suspense, useEffect, useRef, useState } from 'react'
import { Braces, CornerDownLeft, Plus, Save, X } from 'lucide-react'
import { NumberField } from '../../components/controls/NumberField'
import { Select } from '../../components/controls/Select'
import {
  AGG_FN_DISTINCT,
  AGG_FN_LABELS,
  CAST_TARGETS,
  type AggFn,
  type CastTarget,
  DIM_OP_LABELS,
  FILTER_OPS,
  quoteIdent,
  tableAlias,
  type BucketStep,
  type DimOp,
  type FilterOp,
  type Fragment,
} from '../../lib/joinBuilder'
import { dtypeHint } from '../../lib/dtypeLabels'
import {
  FIELD_CATEGORY_LABELS,
  aggFnAcceptsDtype,
  fieldCategoryOf,
  fieldProblem,
  type FieldCategory,
} from '../../lib/fragmentSources'
import { LazySqlMonacoEditor as SqlMonacoEditor, type SqlMonacoEditorHandle } from '../import/index'
import type { DialogSource } from './FragmentListDialog'
import { IconButton } from '../../components/controls/IconButton'
import { Badge } from '../../components/controls/Badge'
import { DialogLayer } from '../../components/modals/DialogLayer'

/**
 * Monaco 是 6MB 级的 chunk：卡片的其余部分先出来，编辑器后到
 * （跟向导里"查看 SQL"那条一个做法）。
 */
/**
 * 「新建字段」的编辑卡（二级弹窗）。
 *
 * 为什么列表那一行不就地编辑：四档的参数形状完全不同（计算 = 字段 + 算法 + 去重 + 窗口 + 分组；
 * 维度 = 字段 + 函数 + 参数；分桶 = 好几条条件；高级 = 一段 SQL），塞进一行必然挤成一团。
 * 清单保持"一眼看全部"（只展示），要改哪一条就点开这张卡——**选大类、起名字、填参数都在这里**
 * （用户："外面只展示了，因为都在第二个弹窗里选择和命名"）。
 *
 * 这一版落地的是**计算**（聚合）、**高级**（表达式）与既有的**改类型**；维度/分桶两档先占位
 * （下拉里可见但禁用，写明"还没做"），免得用户以为整块功能没开工。
 *
 * **没有页脚**：右上角只有两枚（用户："关闭按钮放在右上角，用应用统一样式"）——
 * `保存`（留下这一条的改动、回列表）与 `✕`（放弃这一条这次的改动）。
 * 卡片里的改动虽然是即时写进草稿的，但 ✕ 会把它**退回打开卡片前的样子**，
 * 所以这两枚各做各的事、不重复；真正落库（写回定义）仍然只有列表底部那枚「保存」。
 * **删除不在这张卡里**：列表每行右侧就有「移除」，一处只做一件事。
 */
export function FieldEditCard({
  fragment,
  sources,
  onChange,
  onSave,
  onCancel,
}: {
  fragment: Fragment
  sources: DialogSource[]
  onChange: (next: Fragment) => void
  /** 保存：留下这一条的改动、回列表（真正落库仍然只有列表那枚「保存」）。 */
  onSave: () => void
  /** ✕ / 点遮罩：**放弃这一条这次的改动**（回到打开卡片前的样子）。 */
  onCancel: () => void
}) {
  const category = fieldCategoryOf(fragment)
  const firstTable = sources[0]?.alias ?? ''
  /** 高级档那台编辑器（「格式化」与「插入字段」都走它）。 */
  const exprRef = useRef<SqlMonacoEditorHandle>(null)
  /** 高级档上面那对"选表 / 选字段"（只用来往表达式里插引用，不是这条片段的来源）。 */
  const [pickTable, setPickTable] = useState(() => sources[0]?.alias ?? '')
  const [pickField, setPickField] = useState('')

  /**
   * 换大类：参数形状完全不同，所以换档就是换一条新片段。
   *
   * **名字留着**（`fragmentName`）：用户往往是先写名字再挑实现方式，换档时把刚打的名字抹掉
   * 是最容易让人白干的一种"贴心"。（改类型没有"新列名"这个概念，所以那一档带不过去。）
   */
  const setCategory = (next: FieldCategory) => {
    if (next === category) return
    if (next === 'calc') {
      onChange({
        kind: 'agg',
        table: '',
        field: '',
        fn: 'sum',
        window: true,
        name: fragmentName(fragment),
      })
    } else if (next === 'dim') {
      // 默认落在「去空格」：零额外参数，打开就能选字段（其余档再选函数）
      onChange({ kind: 'dim', op: 'trim', table: '', fields: [], name: fragmentName(fragment) })
    } else if (next === 'bucket') {
      // 起点是「按条件」：一个空档都不预置（与"新建筛选"同一套"不给默认值"），
      // 兜底那一档必须自己写（"都不满足兜到哪"不能靠猜）
      onChange({
        kind: 'bucket',
        mode: 'conds',
        table: '',
        field: '',
        conds: [],
        nullLabel: '',
        elseLabel: '',
        name: fragmentName(fragment),
      })
    } else if (next === 'adv') {
      onChange({ kind: 'derive', name: fragmentName(fragment), expression: '' })
    } else if (next === 'cast') {
      onChange({ kind: 'cast', field: '', target: 'INTEGER' })
    }
  }

  const name = fragmentName(fragment)

  /**
   * 卡片里的「保存」也要**检查必填项**（用户："新建字段里面，所有的必填项，在实际设置的那个弹窗里，
   * 点保存也检查一下，如果有没填的，不给保存"）：缺什么就说什么，抖一下头，不关卡片。
   * 口径与列表那枚「保存」、以及 `buildSql` 的 inert 判据是同一个 `fieldProblem`（连"这一列算不了
   * 求和"那条也算在里面——它要 `sources` 里的列类型）。
   */
  const [saveHint, setSaveHint] = useState<string | null>(null)
  const [shaking, setShaking] = useState(false)
  // 一改就重新算：用户把缺的那格填上，提示自己就没了
  useEffect(() => setSaveHint(null), [fragment])
  useEffect(() => {
    if (!shaking) return
    const id = window.setTimeout(() => setShaking(false), 360)
    return () => window.clearTimeout(id)
  }, [shaking])

  const submit = () => {
    const problem = fieldProblem(fragment, sources)
    if (problem !== null) {
      setSaveHint(problem)
      setShaking(true)
      return
    }
    onSave()
  }

  return (
    <DialogLayer
      overlayClassName="fcard-overlay"
      className="fcard"
      onClose={onCancel}
      ariaLabel="编辑字段"
    >
      <div className={`fcard__head${shaking ? ' fcard__head--shake' : ''}`}>
        <span className="fcard__title">编辑字段</span>
        <Badge size="sm" shape="rect" tone="quiet">
          {FIELD_CATEGORY_LABELS[category]}
        </Badge>
        <span className="phead__spacer" />
        {saveHint && <span className="fcard__error">{saveHint}</span>}
        {/* 右上角两枚：**保存**（留下这一条的改动、回列表）与 ✕（**放弃这一条这次的改动**）。
              原来是"删除 + 关闭"——那两枚一个把这一条删掉、一个只把卡片关掉，而删除这件事列表
              每行右侧已经有「移除」了（用户："这个变成保存吧，因为现在两个按钮工作重复了"），
              于是这一格改成本来缺的那枚保存，删除只留列表那一处。 */}
        <IconButton
          // 与 ✕ 同一档（静止都是素 icon 按钮），只是 hover 走中性那套（浅底 + 强调色）：
          // 用户："保存的样式跟叉一样，就是 hover 是蓝色风格的而已"
          label="保存"
          title="保存"
          onClick={submit}
        >
          <Save size={13} />
        </IconButton>
        <IconButton variant="danger" label="放弃这次改动" title="放弃这次改动" onClick={onCancel}>
          <X size={13} />
        </IconButton>
      </div>

      <div className="fcard__body">
        {/* 第 1 行：字段名（这一条产物的列名）。第 2 行才是"这个字段怎么来的"（原「大类」，用户
              让把它叫「字段设置」）——先名后设置，跟左侧清单里那一行的读法一致。 */}
        <div className="fcard__row">
          <span className="fcard__label">字段名</span>
          <input
            className="flist__input"
            style={{ flex: 1 }}
            aria-label="字段名"
            placeholder="字段名"
            value={name}
            onChange={(e) => onChange({ ...fragment, name: e.target.value } as Fragment)}
          />
        </div>

        <div className="fcard__row">
          <span className="fcard__label">字段设置</span>
          <Select
            value={category}
            // 顺序：改类型 / 计算 / 维度 / 分桶 ──（分隔线）── 高级（自定义 SQL）。
            // 分那条线是因为前四档都是"选字段 + 选算法"的可视化玩法，高级是自己写 SQL，是另一种玩法。
            options={[
              { value: 'cast', label: FIELD_CATEGORY_LABELS.cast },
              { value: 'calc', label: FIELD_CATEGORY_LABELS.calc },
              { value: 'dim', label: FIELD_CATEGORY_LABELS.dim },
              { value: 'bucket', label: FIELD_CATEGORY_LABELS.bucket },
              {
                value: 'adv',
                label: `${FIELD_CATEGORY_LABELS.adv}（自定义SQL）`,
                dividerBefore: true,
              },
            ]}
            onChange={(v) => setCategory(v as FieldCategory)}
            ariaLabel="字段设置"
            size="sm"
          />
        </div>

        {fragment.kind === 'agg' && (
          <AggFields
            fragment={fragment}
            sources={sources}
            onChange={onChange}
            firstTable={firstTable}
          />
        )}

        {/* 改类型档：跟计算档同一个排法——**一个控件一行**（三个下拉并排更挤） */}
        {fragment.kind === 'dim' && (
          <DimFields fragment={fragment} sources={sources} onChange={onChange} />
        )}

        {fragment.kind === 'bucket' && (
          <BucketFields fragment={fragment} sources={sources} onChange={onChange} />
        )}

        {fragment.kind === 'cast' && (
          <>
            <div className="fcard__row">
              <span className="fcard__label">来源表</span>
              <Select
                value={tableOf(fragment.field, sources, firstTable)}
                options={sources.map((s) => ({ value: s.alias, label: sourceLabel(s) }))}
                onChange={(v) =>
                  // 换表：字段**空着等选**（不替你落到第一个列上——那是个你没做过的决定）。
                  // 写成 `会员.`（只看表、列留空）：这一档的"表"就存在这个引用里，
                  // 清成空串会让上面那格表下拉跳回第一个表；列留空的那条会被 `buildSql` 当半填跳过。
                  onChange({ ...fragment, field: `${v}.` })
                }
                ariaLabel="来源表"
                size="sm"
              />
            </div>
            <div className="fcard__row">
              <span className="fcard__label">字段</span>
              <Select
                value={fragment.field}
                options={fieldOptions(
                  sources,
                  tableOf(fragment.field, sources, firstTable),
                  `${tableOf(fragment.field, sources, firstTable)}.`,
                )}
                onChange={(v) => onChange({ ...fragment, field: v })}
                ariaLabel="字段"
                placeholder="选字段"
                size="sm"
                searchable
              />
            </div>
            <div className="fcard__row">
              <span className="fcard__label">类型转成</span>
              <Select
                value={fragment.target}
                options={CAST_TARGETS.map((t) => ({ value: t.value, label: t.label }))}
                onChange={(v) => onChange({ ...fragment, target: v as CastTarget })}
                ariaLabel="类型转成"
                size="sm"
              />
            </div>
          </>
        )}

        {fragment.kind === 'derive' && (
          <>
            {/* 选表 + 选字段 + 插入，**都在「插入字段」这一行上**（用户："这个合并成一行，标题是插入字段，
                  现在这样引导不明确"——原来分成"来源表 / 字段"两行，看着像在给这条片段定来源，其实它只是
                  "往下面那段表达式里插一个引用"）。
                  插进去的是**SQL 里真在用的那个引用**（`a."列"`：表别名按来源顺序算，与生成的 SELECT 一致）。 */}
            <div className="fcard__row">
              <span className="fcard__label">插入字段</span>
              <Select
                value={pickTable}
                options={sources.map((s) => ({ value: s.alias, label: sourceLabel(s) }))}
                onChange={(v) => {
                  setPickTable(v)
                  setPickField('') // 换表：字段空着等选（插入按钮没选之前是灰的）
                }}
                ariaLabel="插入字段：哪张表"
                placeholder="选表"
                size="sm"
              />
              <Select
                value={pickField}
                options={fieldOptions(sources, pickTable)}
                onChange={setPickField}
                ariaLabel="插入字段：哪个字段"
                placeholder="选字段"
                size="sm"
                searchable
              />
              <IconButton
                label="插入到表达式"
                title="插入到表达式"
                disabled={pickField === ''}
                onClick={() => {
                  const at = sources.findIndex((s) => s.alias === pickTable)
                  exprRef.current?.insertText(
                    `${tableAlias(at < 0 ? 0 : at)}.${quoteIdent(pickField)}`,
                  )
                }}
              >
                <CornerDownLeft size={13} />
              </IconButton>
            </div>

            {/* 标签那一行右侧那枚：把这段表达式排一下版（跟编辑器里 Shift+Alt+F 同一个格式化器） */}
            <div className="fcard__row">
              <span className="fcard__label">表达式</span>
              <span className="phead__spacer" />
              <IconButton label="格式化" title="格式化" onClick={() => exprRef.current?.format()}>
                <Braces size={13} />
              </IconButton>
            </div>
            {/* 高级档要的就是编辑器：字段补全直接给（`tables` 传进去），
                  **不另给"插入字段"按钮**（用户："高级档用 monaco 有提示啊，不用额外加按钮"）。
                  外观与"看这一列的 SQL"那个窗口**完全一致**（不再走 compact 那档），
                  只是关掉语句级诊断——按整条语句解析会把裸表达式整段标红。 */}
            <div className="fcard__editor">
              <Suspense fallback={<p className="empty-hint">正在加载编辑器…</p>}>
                <SqlMonacoEditor
                  ref={exprRef}
                  value={fragment.expression}
                  onChange={(next) => onChange({ ...fragment, expression: next })}
                  dialect="duckdb"
                  diagnostics={false}
                  // 喂给补全的是**SQL 表别名**（a/b/c，按来源顺序）：这段表达式是拼进生成的 SELECT 的，
                  // 里面认的就是 a/b/c（喂来源别名的话补出来的是 `"复合数据集测试"."列"`，跑不通）
                  tables={sources.map((source, i) => ({
                    name: tableAlias(i),
                    columns: source.columns,
                  }))}
                  tabId="field-expr"
                />
              </Suspense>
            </div>
          </>
        )}
      </div>
    </DialogLayer>
  )
}

/** 计算档的参数：来源表 / 字段 / 去重 / 计算方式 / 窗口 + 分组依据。 */
function AggFields({
  fragment,
  sources,
  onChange,
  firstTable,
}: {
  fragment: Extract<Fragment, { kind: 'agg' }>
  sources: DialogSource[]
  onChange: (next: Fragment) => void
  firstTable: string
}) {
  const table = fragment.table.trim()
  const dtypes = dtypesOf(sources, table)
  const distinctMode = fragment.fn === undefined ? 'no' : AGG_FN_DISTINCT[fragment.fn]
  const distinctOn = fragment.distinct === true && distinctMode === 'ok'
  const windowOn = fragment.window !== false
  /** 去重**真的用不了**（算法是最大值/最小值/行数）；计算方式还没选时不算"用不了"，不灰。 */
  const distinctBlocked = fragment.fn !== undefined && distinctMode !== 'ok'
  const patch = (next: Partial<Extract<Fragment, { kind: 'agg' }>>) =>
    onChange({ ...fragment, ...next })

  /** 上一格还没选字段就点 ＋：抖一下那一格并说清是什么事（`tick` 用来重放动画）。 */
  const [shakeMissing, setShakeMissing] = useState(false)
  const [shakeTick, setShakeTick] = useState(0)
  useEffect(() => {
    if (!shakeMissing) return
    // 只亮一会儿就收回（跟"复制成功"那枚对号同一套），别让卡片一直红着
    const id = window.setTimeout(() => setShakeMissing(false), 2400)
    return () => window.clearTimeout(id)
  }, [shakeMissing])

  /**
   * 加一行分组依据。**上面那格没配好就不给加**：用户："上一个字段没配置，就不给新增新的依据，
   * 并且前端还会抖一抖那个未配置字段提示要配置"。抖的是那一格（不是 ＋），因为要指的就是它。
   */
  const addPartition = () => {
    const list = fragment.partition ?? []
    if (list.some((p) => p.column.trim() === '')) {
      setShakeMissing(false)
      setShakeTick((t) => t + 1)
      setShakeMissing(true)
      return
    }
    patch({ partition: [...list, { alias: firstTable, column: '' }] })
  }

  return (
    <>
      {/* 来源表与字段**各占一行**（用户："这俩拆成两行吧"）：两个下拉并排时，
          长表名 + 长列名挤在一行里都要自己的省略号，谁也读不全 */}
      <div className="fcard__row">
        <span className="fcard__label">来源表</span>
        <Select
          value={table}
          options={sources.map((s) => ({ value: s.alias, label: sourceLabel(s) }))}
          // 换表：字段空着等选
          onChange={(v) => patch({ table: v, field: '' })}
          ariaLabel="来源表"
          placeholder="选表"
          size="sm"
        />
      </div>

      <div className="fcard__row">
        <span className="fcard__label">字段</span>
        <Select
          value={fragment.field}
          options={fieldOptions(sources, table)}
          onChange={(v) => patch({ field: v })}
          ariaLabel="字段"
          placeholder="选字段"
          size="sm"
          searchable
          disabled={fragment.fn === 'rows'}
        />
      </div>

      {/* 计算方式：铺开的按钮组（不是下拉）。
          按**列类型**把算不了的置灰——**还留在原位，只是点不动**（用户："不要做不给，只是把对应的内容
          置灰不给点就好了，不要完全不展示"）：文本列不给「求和 / 平均值」，数值列才给。
          类型读不到（还没加载 / 这份来源没有类型信息）就**什么都不拦**：不知道就别猜。 */}
      <div className="fcard__row">
        <span className="fcard__label">计算方式</span>
        <div className="fcard__chips">
          {(Object.keys(AGG_FN_LABELS) as AggFn[]).map((fn) => {
            const dtype = dtypes[fragment.field]
            // 与 `fieldProblem` 里"这一列算不了求和"那句共用同一个判断
            const blocked = !aggFnAcceptsDtype(fn, dtype)
            return (
              <button
                key={fn}
                type="button"
                className={`fcard__chip${fragment.fn === fn ? ' fcard__chip--on' : ''}`}
                aria-pressed={fragment.fn === fn}
                disabled={blocked}
                title={
                  blocked
                    ? `这一列是「${dtypeHint(dtype)}」，算不了${AGG_FN_LABELS[fn]}`
                    : undefined
                }
                onClick={() => patch({ fn, distinct: false })}
              >
                {AGG_FN_LABELS[fn]}
              </button>
            )
          })}
        </div>
      </div>

      {/* 分界线（用户画的位置）：上面那一截是"这条字段怎么算"（来源表 / 字段 / 计算方式），
          下面这一截是"算法选项与分组"（去重 / 窗口函数 / 分组依据）。只跟内容一样宽，
          **不连到卡片左右两条边**。 */}
      <span className="fcard__sep" aria-hidden="true" />

      {/* 去重 / 窗口函数：**一组二选一的纯文字开关**（用户："直接做成选择的排他就行了，点窗口函数，
          去重取消，点去重，窗口函数取消，只有真实不支持 distinct、窗口函数的计算才置灰"；
          随后又问过一次"为什么这个又跟之前不一样了……你怎么又给他弄成灰的了"）——
          **两枚都点得动**，点哪个另一个就取消；再点一次自己取消（两枚都不亮 = 既不套窗口也不去重）。
          灰色只留给"算法本身不支持去重"：最大值/最小值（no-op）与行数（没有列）；
          **计算方式还没选时不去灰**（那时谈不上支持不支持，别让用户以为点不动）。
          ⚠️ 另外提醒一句：它其实**不是字段级的事实**——一条 SELECT 只能有一个形态（套窗口 = 行数不变 /
          不套窗口 = GROUP BY），两个计算字段各选一种时生成的 SQL 跑不通，`buildSql` 会如实报出来。 */}
      <div className="fcard__row">
        <div className="fcard__chips">
          <button
            type="button"
            className={`fcard__chip${distinctOn ? ' fcard__chip--on' : ''}`}
            aria-pressed={distinctOn}
            aria-label="去重"
            disabled={distinctBlocked}
            title={
              distinctMode === 'noop'
                ? '最大值/最小值去不去重结果一样，所以这枚开关对它不生效'
                : distinctMode === 'no'
                  ? '行数没有可去重的列（COUNT(*)）'
                  : '按"不同的值"算（例：同一客户出现两次只算一次）；窗口函数会跟着关掉'
            }
            // 二选一：点它就等于选了"去重"这一侧，窗口那一枚自动取消
            onClick={() =>
              patch(distinctOn ? { distinct: false } : { distinct: true, window: false })
            }
          >
            去重
          </button>
          <button
            type="button"
            className={`fcard__chip${windowOn ? ' fcard__chip--on' : ''}`}
            aria-pressed={windowOn}
            aria-label="窗口函数"
            title={
              windowOn
                ? '套窗口：行数不变，多一列按分组算出来的值'
                : '不套窗口：整条查询按分组塌成一行（GROUP BY）；去重会跟着关掉'
            }
            // 二选一：点它就等于选了"套窗口"这一侧，去重那一枚自动取消
            onClick={() => patch(windowOn ? { window: false } : { window: true, distinct: false })}
          >
            窗口函数
          </button>
        </div>
      </div>

      {/* 分组依据：**一开始只有一枚 ＋**，点一下用下拉选字段，后面那枚 ＋ 还在（用户：
          "最开始是个+，点了+就用 select 选择字段，然后后面依然有个+"）。
          一行都没配 = 默认按关联键分组。 */}
      {windowOn && (
        <div className="fcard__row">
          <span className="fcard__label">分组依据</span>
          <div className="fcard__chips">
            {(fragment.partition ?? []).map((p, i) => (
              <span
                className={`fcard__part${p.column.trim() === '' && shakeMissing ? ' fcard__part--missing' : ''}${
                  p.column.trim() === '' && shakeMissing ? ' fcard__part--shake' : ''
                }`}
                // 抖动重放：把 tick 揉进 key，重挂一次才会重新播动画（与列表弹窗那几行同一套）
                key={
                  p.column.trim() === '' && shakeMissing
                    ? `${i}-${p.column}-${shakeTick}`
                    : `${i}-${p.column}`
                }
              >
                <Select
                  value={p.column}
                  options={fieldOptions(sources, firstTable)}
                  onChange={(v) =>
                    patch({
                      partition: (fragment.partition ?? []).map((q, j) =>
                        j === i ? { alias: firstTable, column: v } : q,
                      ),
                    })
                  }
                  ariaLabel={`分组依据第 ${i + 1} 个字段`}
                  placeholder="选字段"
                  size="sm"
                />
                <IconButton
                  // **在框里**（外层 `.fcard__part` 画那圈边框，下拉自己那圈让出来）、紧挨着下拉箭头：
                  // 静止就是红底红字，hover 走共享 `.iconbtn--danger` 那套（更深一档的红底红字）。
                  // 用户："把 x 做到框里，下拉按钮旁边，红底红色，然后也要有 hover 样式"
                  variant="danger"
                  className="fcard__part-del"
                  label={`移除分组依据第 ${i + 1} 个字段`}
                  title="移除"
                  onClick={() => {
                    const next = (fragment.partition ?? []).filter((_, j) => j !== i)
                    // 删空了 = 回到"按关联键分组"
                    patch({ partition: next.length === 0 ? undefined : next })
                  }}
                >
                  <X size={10} />
                </IconButton>
              </span>
            ))}
            <IconButton
              className="fcard__add"
              label="添加分组依据"
              title="添加"
              onClick={addPartition}
            >
              <Plus size={13} />
            </IconButton>
            {shakeMissing && <span className="fcard__error">还没选字段</span>}
          </div>
        </div>
      )}
    </>
  )
}

/**
 * 维度档的参数：来源表 → 字段（拼接 / 合并空值可多格）→ 函数 → 函数自己那一两个参数。
 *
 * 为什么函数放在字段下面：跟计算档一个排法（先"在哪张表上动哪个字段"，再"怎么动"），
 * 四档的读法一致，换档不用重新找位置。
 */
function DimFields({
  fragment,
  sources,
  onChange,
}: {
  fragment: Extract<Fragment, { kind: 'dim' }>
  sources: DialogSource[]
  onChange: (next: Fragment) => void
}) {
  const table = fragment.table.trim()
  const fields = fragment.fields ?? []
  const patch = (next: Partial<Extract<Fragment, { kind: 'dim' }>>) =>
    onChange({ ...fragment, ...next })
  /** 拼接 / 合并空值：字段可以好几格；其余档只留第一格。 */
  const many = fragment.op === 'concat' || fragment.op === 'coalesce'

  /** 上一格还没选字段就点 ＋：与「分组依据」同一套（抖那一格 + 说一句，不给你加新行）。 */
  const [shakeMissing, setShakeMissing] = useState(false)
  const [shakeTick, setShakeTick] = useState(0)
  useEffect(() => {
    if (!shakeMissing) return
    const id = window.setTimeout(() => setShakeMissing(false), 2400)
    return () => window.clearTimeout(id)
  }, [shakeMissing])

  const addField = () => {
    if (fields.some((f) => f.trim() === '')) {
      setShakeMissing(false)
      setShakeTick((t) => t + 1)
      setShakeMissing(true)
      return
    }
    patch({ fields: [...fields, ''] })
  }

  return (
    <>
      <div className="fcard__row">
        <span className="fcard__label">来源表</span>
        <Select
          value={table}
          options={sources.map((s) => ({ value: s.alias, label: sourceLabel(s) }))}
          // 换表：字段**空着等选**（多格那套整组清掉——旧表的列名对新表没有意义）
          onChange={(v) => patch({ table: v, fields: [] })}
          ariaLabel="来源表"
          placeholder="选表"
          size="sm"
        />
      </div>

      {/* 字段：**只有一个字段的档（截取 / 去空格 / 大写 / 小写）就是一个普通下拉**——
          那儿挂一枚 ✕ 既难看又误导（用户："这里如果是只需要选一个字段的，就不要这个 x 的样式了，
          不好看诶，也会误导"）。拼接 / 合并空值才用「分组依据」那套"框里带 ✕"的多格（＋ 也在那儿）。 */}
      <div className="fcard__row">
        <span className="fcard__label">字段</span>
        {many ? (
          <div className="fcard__chips">
            {(fields.length === 0 ? [''] : fields).map((f, i) => (
              <span
                className={`fcard__part${f.trim() === '' && shakeMissing ? ' fcard__part--missing' : ''}${
                  f.trim() === '' && shakeMissing ? ' fcard__part--shake' : ''
                }`}
                key={f.trim() === '' && shakeMissing ? `${i}-${f}-${shakeTick}` : `${i}-${f}`}
              >
                <Select
                  value={f}
                  options={fieldOptions(sources, table)}
                  onChange={(v) =>
                    patch({
                      fields:
                        fields.length === 0 ? [v] : fields.map((each, j) => (j === i ? v : each)),
                    })
                  }
                  ariaLabel={`维度字段第 ${i + 1} 个`}
                  placeholder="选字段"
                  size="sm"
                  searchable
                />
                <IconButton
                  variant="danger"
                  className="fcard__part-del"
                  label={`移除维度字段第 ${i + 1} 个`}
                  title="移除"
                  onClick={() => patch({ fields: fields.filter((_, j) => j !== i) })}
                >
                  <X size={10} />
                </IconButton>
              </span>
            ))}
            <IconButton className="fcard__add" label="添加维度字段" title="添加" onClick={addField}>
              <Plus size={13} />
            </IconButton>
            {shakeMissing && <span className="fcard__error">还没选字段</span>}
          </div>
        ) : (
          <Select
            value={fields[0] ?? ''}
            options={fieldOptions(sources, table)}
            // 单字段档只留一格（换档时已经把多余的截掉了，这里再取一次是防御）
            onChange={(v) => patch({ fields: [v] })}
            ariaLabel="维度字段第 1 个"
            placeholder="选字段"
            size="sm"
            searchable
          />
        )}
      </div>

      <div className="fcard__row">
        <span className="fcard__label">函数</span>
        <div className="fcard__chips">
          {(Object.keys(DIM_OP_LABELS) as DimOp[]).map((op) => (
            <button
              key={op}
              type="button"
              className={`fcard__chip${fragment.op === op ? ' fcard__chip--on' : ''}`}
              aria-pressed={fragment.op === op}
              onClick={() =>
                patch({
                  op,
                  // 单字段的档（截取/去空格/大写/小写）只留第一格
                  fields: op === 'concat' || op === 'coalesce' ? fields : fields.slice(0, 1),
                })
              }
            >
              {DIM_OP_LABELS[op]}
            </button>
          ))}
        </div>
      </div>

      <span className="fcard__sep" aria-hidden="true" />

      {fragment.op === 'substr' && (
        <div className="fcard__row">
          <span className="fcard__label">从第几个字</span>
          <NumberField
            bare
            className="flist__input fcard__num"
            min={1}
            ariaLabel="从第几个字开始"
            value={fragment.start ?? 1}
            onValue={(v) => patch({ start: v })}
          />
          <span className="fcard__label">取几个字</span>
          <NumberField
            bare
            allowEmpty
            className="flist__input fcard__num"
            min={1}
            ariaLabel="取几个字"
            placeholder="不填到结尾"
            value={fragment.length ?? null}
            onValue={(v) => patch({ length: v })}
            onEmpty={() => patch({ length: undefined })}
          />
        </div>
      )}

      {fragment.op === 'concat' && (
        <div className="fcard__row">
          <span className="fcard__label">连接符</span>
          <input
            className="flist__input"
            aria-label="连接符"
            placeholder="直接接"
            value={fragment.sep ?? ''}
            onChange={(e) => patch({ sep: e.target.value })}
          />
        </div>
      )}

      {fragment.op === 'coalesce' && (
        <div className="fcard__row">
          <span className="fcard__label">兜底文本</span>
          <input
            className="flist__input"
            aria-label="兜底文本"
            placeholder="全都为空时用"
            value={fragment.fallback ?? ''}
            onChange={(e) => patch({ fallback: e.target.value })}
          />
        </div>
      )}
    </>
  )
}

/**
 * 分桶档的参数：来源表 / 字段 / 做法（按条件 or 等宽区间）→ 分界线 → 各档 + 空值那一档 + 兜底那一档。
 *
 * 「空值去哪一桶」与「都不满足兜到哪」是**必答**的两件事（设计稿里钉的）：前者留空 = 不单独成桶、
 * 跟着兜底走；后者必填，不填就不生成（`bucketProblem` 拦在前端）。
 */
function BucketFields({
  fragment,
  sources,
  onChange,
}: {
  fragment: Extract<Fragment, { kind: 'bucket' }>
  sources: DialogSource[]
  onChange: (next: Fragment) => void
}) {
  const table = fragment.table.trim()
  const patch = (next: Partial<Extract<Fragment, { kind: 'bucket' }>>) =>
    onChange({ ...fragment, ...next })
  const steps = fragment.conds ?? []
  const setStep = (i: number, next: Partial<BucketStep>) =>
    patch({ conds: steps.map((each, j) => (j === i ? { ...each, ...next } : each)) })

  return (
    <>
      <div className="fcard__row">
        <span className="fcard__label">来源表</span>
        <Select
          value={table}
          options={sources.map((s) => ({ value: s.alias, label: sourceLabel(s) }))}
          // 换表：字段空着等选
          onChange={(v) => patch({ table: v, field: '' })}
          ariaLabel="来源表"
          placeholder="选表"
          size="sm"
        />
      </div>

      <div className="fcard__row">
        <span className="fcard__label">字段</span>
        <Select
          value={fragment.field}
          options={fieldOptions(sources, table)}
          onChange={(v) => patch({ field: v })}
          ariaLabel="分桶字段"
          placeholder="选字段"
          size="sm"
          searchable
        />
      </div>

      <div className="fcard__row">
        <span className="fcard__label">做法</span>
        <div className="fcard__chips">
          <button
            type="button"
            className={`fcard__chip${fragment.mode !== 'range' ? ' fcard__chip--on' : ''}`}
            aria-pressed={fragment.mode !== 'range'}
            onClick={() => patch({ mode: 'conds' })}
          >
            按条件
          </button>
          <button
            type="button"
            className={`fcard__chip${fragment.mode === 'range' ? ' fcard__chip--on' : ''}`}
            aria-pressed={fragment.mode === 'range'}
            onClick={() => patch({ mode: 'range' })}
          >
            等宽区间
          </button>
        </div>
      </div>

      <span className="fcard__sep" aria-hidden="true" />

      {fragment.mode === 'range' ? (
        <div className="fcard__row">
          <span className="fcard__label">最小</span>
          <NumberField
            bare
            allowEmpty
            className="flist__input fcard__num"
            ariaLabel="区间最小"
            value={fragment.min ?? null}
            onValue={(v) => patch({ min: v })}
            onEmpty={() => patch({ min: undefined })}
          />
          <span className="fcard__label">最大</span>
          <NumberField
            bare
            allowEmpty
            className="flist__input fcard__num"
            ariaLabel="区间最大"
            value={fragment.max ?? null}
            onValue={(v) => patch({ max: v })}
            onEmpty={() => patch({ max: undefined })}
          />
          <span className="fcard__label">切几段</span>
          <NumberField
            bare
            allowEmpty
            className="flist__input fcard__num"
            min={1}
            ariaLabel="切几段"
            value={fragment.bins ?? null}
            onValue={(v) => patch({ bins: v })}
            onEmpty={() => patch({ bins: undefined })}
          />
        </div>
      ) : (
        <>
          {steps.map((step, i) => (
            <div className="fcard__row" key={`${i}-${step.op}`}>
              <span className="fcard__label">第 {i + 1} 档</span>
              <Select
                value={step.op}
                options={FILTER_OPS.map((o) => ({ value: o.value, label: o.label }))}
                onChange={(v) => setStep(i, { op: v as FilterOp })}
                ariaLabel={`第 ${i + 1} 档条件`}
                size="sm"
              />
              {FILTER_OPS.find((o) => o.value === step.op)?.needsValue !== false && (
                <input
                  className="flist__input fcard__cond-value"
                  aria-label={`第 ${i + 1} 档的值`}
                  placeholder="值"
                  value={step.value}
                  onChange={(e) => setStep(i, { value: e.target.value })}
                />
              )}
              <input
                className="flist__input fcard__cond-label"
                aria-label={`第 ${i + 1} 档叫什么`}
                placeholder="这一档叫什么"
                value={step.label}
                onChange={(e) => setStep(i, { label: e.target.value })}
              />
              <IconButton
                variant="danger"
                label={`移除第 ${i + 1} 档`}
                title="移除"
                onClick={() => patch({ conds: steps.filter((_, j) => j !== i) })}
              >
                <X size={10} />
              </IconButton>
            </div>
          ))}
          <div className="fcard__row">
            <span className="fcard__label" />
            <IconButton
              className="fcard__add"
              label="添加一档"
              title="添加"
              onClick={() => patch({ conds: [...steps, { op: '>=', value: '', label: '' }] })}
            >
              <Plus size={13} />
            </IconButton>
          </div>
        </>
      )}

      {/* 分桶必须显式交代的两件事 */}
      <div className="fcard__row">
        <span className="fcard__label">空值 → </span>
        <input
          className="flist__input"
          aria-label="空值这一档叫什么"
          placeholder="不单独成桶"
          value={fragment.nullLabel ?? ''}
          onChange={(e) => patch({ nullLabel: e.target.value })}
        />
      </div>
      <div className="fcard__row">
        <span className="fcard__label">其它 → </span>
        <input
          className="flist__input"
          aria-label="都不满足兜到哪一档"
          placeholder="都不满足时写这一档"
          value={fragment.elseLabel}
          onChange={(e) => patch({ elseLabel: e.target.value })}
        />
      </div>
    </>
  )
}

/** 这一条片段在编辑卡里显示的名字（只有"新列名"是各档共有的概念）。 */
function fragmentName(fragment: Fragment): string {
  return 'name' in fragment ? fragment.name : ''
}

function sourceLabel(source: DialogSource): string {
  return source.alias === source.datasetName
    ? source.alias
    : `${source.alias}（${source.datasetName}）`
}

function columnsOf(sources: DialogSource[], alias: string): string[] {
  return sources.find((s) => s.alias === alias)?.columns ?? []
}

/** 某张表「列名 → 类型」的表（读不到类型就是空表 ⇒ 界面什么都不拦）。 */
function dtypesOf(sources: DialogSource[], alias: string): Record<string, string> {
  return sources.find((s) => s.alias === alias)?.dtypes ?? {}
}

/**
 * 字段下拉的选项：名字 + 右侧一枚**类型小灰字**（`Select` 的 `hint` 就是为这个准备的）。
 *
 * 为什么要露出来：用户在这一屏看不到数据类型，于是"文本列点求和"这种事只能等 DuckDB 报错。
 * 露出来之后，置灰的那几枚按什么灰的也一眼看得懂。
 */
function fieldOptions(
  sources: DialogSource[],
  alias: string,
  prefix = '',
): Array<{ value: string; label: string; hint?: string }> {
  const dtypes = dtypesOf(sources, alias)
  return columnsOf(sources, alias).map((c) => ({
    value: `${prefix}${c}`,
    label: c,
    hint: dtypeHint(dtypes[c]),
  }))
}

function tableOf(ref: string, sources: DialogSource[], fallback: string): string {
  const at = ref.lastIndexOf('.')
  const alias = at > 0 ? ref.slice(0, at) : ''
  return sources.some((s) => s.alias === alias) ? alias : fallback
}
