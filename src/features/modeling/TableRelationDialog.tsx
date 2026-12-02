import { useCallback, useState } from 'react'
import { Link2, Save, ServerPlus, Trash2, X } from 'lucide-react'
import { ConfirmDialog } from '../../components/modals/ConfirmDialog'
import { DialogLayer } from '../../components/modals/DialogLayer'
import { JoinConditionRows, type ConditionTable } from './JoinConditionRows'
import { Select } from '../../components/controls/Select'
import {
  JOIN_TYPES,
  addConditionRow,
  type JoinCondition,
  type JoinMap,
  type JoinType,
  type VisualSource,
} from '../../lib/joinBuilder'
import { conditionsText } from '../../lib/joinText'
import { Button } from '../../components/controls/Button'
import { IconButton } from '../../components/controls/IconButton'

/**
 * 「这条连线的关联」弹窗（**点连线上那枚胶囊**打开，用户："我希望还是回到通过点击连线中间 badge
 * 的方式来设置链接"）。
 *
 * 一行 = 主表和本表之间的那条线，左表恒为主表、右表恒为本表（用户："连接线上固定左表右表"），
 * 所以这里只有两件事可配——连接方式、靠哪些列对上。没有方向开关、没有"选一张对方表"：
 * 连线是自动挂出来的，一份来源一条。点开时那一行**直接是展开的**（点胶囊就是为了配它）。
 *
 * 条件**照实**显示：配过就显示配过的，没配过就是空的（写「还没设条件」）——**不替用户填**。
 * 一条线可以只有链接没有条件；这种状态下「下一步」按住，并在画布那枚警告牌上说清是哪张表。
 */
export interface RelationTable extends VisualSource {
  /** 数据集名 + 版本（卡片上那一小行字）。 */
  subtitle: string
  /** SQL 里的表别名（a / b / c…）。 */
  tableAlias: string
  /** 主表 = `FROM` 那张表（每条连线的左端）。 */
  primary: boolean
}

/** 草稿里的**一行** = 一条连线：左表恒为主表，右表就是 `child`。 */
interface RelationRow {
  /** 右表（这条 `ON` 属于它）。主表自己那张卡上，它是"对方表"。 */
  child: string
  type: JoinType
  conditions: JoinCondition[]
}

/**
 * 这条线的草稿：**永远只有一行**（左表 = 主表、右表 = 本表）。
 *
 * 条件**照实**拿过来：配过就是配过，没配过（空）就是空的——**不替用户填一条**（用户："怎么就一直
 * 会有一个默认条件嘞？我删了也不行，应该是允许有链接但条件未配情况啊"）。要加条件，点底部那枚
 * 「新增条件」（那一下才会按同名列给个默认值，见 `addConditionRow`）。
 */
function pickMine(joins: JoinMap, self: string): RelationRow[] {
  const spec = joins[self]
  return [{ child: self, type: spec?.type ?? 'LEFT', conditions: spec?.conditions ?? [] }]
}

/** 草稿合并回整张表：只动**本表这一条线**，其余原样不动。 */
function mergeMine(joins: JoinMap, draft: RelationRow[], self: string): JoinMap {
  const next: JoinMap = { ...joins }
  const row = draft[0]
  if (!row) delete next[self]
  else next[self] = { type: row.type, conditions: row.conditions }
  return next
}

// `stripAlias` / `conditionsText` 都搬到 `lib/joinText.ts` 了（JoinCanvas 里原来是逐字相同的副本）

export function TableRelationDialog({
  table,
  tables,
  joins,
  onChange,
  onClose,
}: {
  table: RelationTable
  /** 这次关联里的全部来源（顺序 = 画布上的顺序）。 */
  tables: RelationTable[]
  joins: JoinMap
  onChange: (joins: JoinMap) => void
  onClose: () => void
}) {
  const self = table.alias
  /** 左表 = 主表（连线两端是固定的）。 */
  const primaryAlias = tables.find((t) => t.primary)?.alias ?? self
  const [draft, setDraft] = useState<RelationRow[]>(() => pickMine(joins, self))
  /** 保存时发现没填完的行：抖一下 + 说一句（`tick` 用来重放动画）。 */
  const [shake, setShake] = useState<{ rows: number[]; tick: number }>({ rows: [], tick: 0 })
  const [saveHint, setSaveHint] = useState<string | null>(null)
  /** 有改动没保存时点 ✕ 的那次询问（`null` = 没开着）。 */
  const [askSave, setAskSave] = useState(false)
  /** 「清除所有条件」点下去的那张二次确认卡（一次点掉一把东西，总该问一声）。 */
  const [confirmClear, setConfirmClear] = useState(false)

  /** 条件行要的表清单（别名 + 字段）。 */
  const conditionTables: ConditionTable[] = tables.map((t) => ({
    alias: t.alias,
    columns: t.columns,
  }))
  const dirty = JSON.stringify(draft) !== JSON.stringify(pickMine(joins, self))
  const tableOf = (alias: string) => tables.find((t) => t.alias === alias) ?? null

  /**
   * 关掉这个弹窗。**有改动没保存就先问一句**（用户："点击 x 的时候，如果有条件没保存，
   * 要弹窗提示需要保存一下"）——这条线是用户点胶囊进来配的，✕ 一按就悄悄丢掉刚填的条件
   * 是最容易让人白干的一种丢数据方式。
   */
  const requestClose = useCallback(() => {
    if (dirty) {
      setAskSave(true)
      return
    }
    onClose()
  }, [dirty, onClose])

  /**
   * 这一行的**另一端**（行上写的就是它）：左边恒为主表。
   *
   * 用户："这个设置的视角该是主表的吧，应该是『左连接 链接的表的名字』" —— 所以行上写的是
   * **被连接的那张表**（主表 LEFT JOIN 它），与生成的 SQL 同序；主表名在条件那几行的列头里。
   */
  const otherAliasOf = (row: RelationRow) => row.child

  /** 这条线现在有几条条件（只有一行，取第 0 行）。 */
  const conditions = draft[0]?.conditions ?? []

  const replace = (index: number, next: Partial<RelationRow>) => {
    setDraft((prev) => prev.map((row, i) => (i === index ? { ...row, ...next } : row)))
    setSaveHint(null)
  }

  /** 没填完的行：条件里还缺列。 */
  const incompleteRows = (rows: RelationRow[]): number[] =>
    rows
      .map((row, index) => ({ row, index }))
      .filter(({ row }) =>
        row.conditions.some(
          (c) =>
            !c.left.includes('.') ||
            !c.right.includes('.') ||
            c.left.endsWith('.') ||
            c.right.endsWith('.'),
        ),
      )
      .map(({ index }) => index)

  /** 写回 + 关窗（保存与"清除所有条件"共用这一步）。 */
  const commit = (rows: RelationRow[]) => {
    onChange(mergeMine(joins, rows, self))
    onClose()
  }

  const save = () => {
    const bad = incompleteRows(draft)
    if (bad.length > 0) {
      setShake((prev) => ({ rows: bad, tick: prev.tick + 1 }))
      setSaveHint(`还有 ${bad.length} 条没填完，补齐才能保存`)
      return
    }
    commit(draft)
  }

  /**
   * 清掉这条线的所有条件：**确认即写回**（用户："点确认后不需要再点保存了"）。
   *
   * 传的是刚算出来的那份空条件（`setDraft` 是异步的，不能指望这里读到新状态）。
   */
  const clearAll = () => {
    const cleared = draft.map((row) => ({ ...row, conditions: [] }))
    setDraft(cleared)
    setSaveHint(null)
    // 关卡片交给 `ConfirmDialog` 的 `onClose`（它确认后会自己调）——两个地方都关会"关两遍"
    commit(cleared)
  }

  return (
    // Esc / 点遮罩与 ✕ 同一套（`requestClose`）；确认卡开着时 Esc 只关那张卡 —— 嵌套的层只有最上面那层响应
    <DialogLayer
      overlayClassName="dlg-overlay"
      className="flist"
      onClose={requestClose}
      ariaLabel={`关联 ${self}`}
    >
      <div className="flist__head">
        <Link2 size={14} aria-hidden="true" />
        <span className="flist__title">关联</span>
        <span className="flist__count">{self}</span>
        <span className="phead__spacer" />
        <IconButton variant="danger" label="关闭" title="关闭" onClick={requestClose}>
          <X size={13} />
        </IconButton>
      </div>

      <div className="flist__body">
        <ul className="flist__list">
          {draft.map((row, index) => {
            const otherAlias = otherAliasOf(row)
            const label = tableOf(otherAlias)?.alias ?? otherAlias
            const summary = conditionsText(row.conditions)
            return (
              <li
                // 抖动重放：把 `tick` 揉进 key（只加 class 的话第二次保存就没动静了）
                key={shake.rows.includes(index) ? `${index}-${shake.tick}` : index}
                className={`flist__row flist__row--open${
                  shake.rows.includes(index) ? ' flist__row--shake' : ''
                }`}
              >
                {/**
                 * 一行读成话（用户："排版变成 左连接（可选）左链接名 条件，然后换行"）：
                 * **连接方式**（就在这一行里改）+ **被连接的表名** + 条件摘要，然后换行接条件那几行。
                 *
                 * 表名写的是**被连接的那张**（这条线的右表），不是主表 —— 视角是主表的：
                 * 这一行读出来就是 `左连接 销售明细`，与生成的 SQL 里那句 JOIN 同序。
                 */}
                <div className="flist__row-head">
                  <div className="flist__form flist__form--tight">
                    <Select
                      className="flist__row-type"
                      value={row.type}
                      options={(Object.keys(JOIN_TYPES) as JoinType[]).map((t) => ({
                        value: t,
                        label: JOIN_TYPES[t].label,
                      }))}
                      onChange={(v) => replace(index, { type: v as JoinType })}
                      ariaLabel={`关联 ${index + 1} 连接方式`}
                      size="sm"
                    />
                    <span className="flist__name">{label}</span>
                    <span className="flist__detail">{summary || '还没设条件'}</span>
                  </div>
                </div>

                {/* 条件那几行：左表（主表）与右表的表名做列头、ON / AND、列与列对齐、
                      每条条件自己的垃圾桶（用户点名"还用那个"） */}
                <div className="cjoin__pop cjoin__pop--inline">
                  <JoinConditionRows
                    anchorAlias={primaryAlias}
                    childAlias={row.child}
                    tables={conditionTables}
                    conditions={row.conditions}
                    onChange={(conditions) => replace(index, { conditions })}
                    scope={`关联 ${index + 1}`}
                  />
                </div>
              </li>
            )
          })}
        </ul>
      </div>

      {/* 底部三枚 icon only、靠右（与「筛选」「新建字段」同一个布局）：新增条件 / 清除所有条件 / 保存。
            「保存」才是真正的保存；✕ / Esc / 点遮罩都要先过一遍"还没保存"那句。 */}
      <div className="flist__foot">
        {saveHint && <span className="flist__error">{saveHint}</span>}
        {!saveHint && dirty && <span className="flist__dirty">未保存</span>}
        <span className="phead__spacer" />
        <Button
          type="button"
          variant="tool"
          iconOnly
          aria-label="新增条件"
          // **不设上限**（用户："为什么会只允许添加三个链接条件嘞？"）：`ON` 后面接几个
          // `AND` 是 SQL 的事，多列联合键（3 列、4 列）很常见，界面没理由替用户截断。
          title="新增一个 AND 条件"
          onClick={() =>
            replace(0, {
              conditions: addConditionRow(conditions, primaryAlias, self, conditionTables),
            })
          }
        >
          <ServerPlus size={14} />
        </Button>
        <Button
          type="button"
          variant="tool"
          iconOnly
          className="flist__clear"
          aria-label="清除所有条件"
          title="清除所有条件"
          disabled={conditions.length === 0}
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
       * 「清除所有条件」的二次确认 —— 直接用共享的 `ConfirmDialog`（与「筛选」「新建字段」那两张、
       * 以及下面「还没保存」那张**同一张卡**）。
       *
       * 原来是手写的同构卡：同一个弹窗里两张确认卡一个带图标一个不带，看着就是两套东西；
       * 换上之后白拿 Esc 与"提交中不许关"（`ConfirmDialog` → `Modal` → `DialogLayer`）。
       * 唯一可见差异是标题行多了那枚橙色警示三角（其余三张卡都有它）。
       */}
      {confirmClear && (
        <ConfirmDialog
          title="清除所有条件"
          message={`是否确认清除这 ${conditions.length} 个条件？`}
          confirmLabel="清除"
          danger
          onClose={() => setConfirmClear(false)}
          onConfirm={clearAll}
        />
      )}

      {/**
       * 有改动没保存时的询问（与「切换主表」那一张同一套 `ConfirmDialog`）：
       * 「保存」= 写回并关掉；「不保存」= 直接丢掉关掉；「取消」= 回去接着改。
       */}
      {askSave && (
        <ConfirmDialog
          title="还没保存"
          message="这条连线的改动还没保存。"
          confirmLabel="保存"
          extraAction={{ label: '不保存', onClick: onClose }}
          onClose={() => setAskSave(false)}
          onConfirm={save}
        />
      )}
    </DialogLayer>
  )
}
