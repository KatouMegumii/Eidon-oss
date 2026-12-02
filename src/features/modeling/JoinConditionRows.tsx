import { Trash2 } from 'lucide-react'
import { Select } from '../../components/controls/Select'
import { JOIN_OPS, type JoinCondition } from '../../lib/joinBuilder'
import { IconButton } from '../../components/controls/IconButton'

/**
 * 关联条件那几行（**点连线上那枚胶囊**开出来的配置弹窗里那一段）。
 *
 * 为什么做成"表名当列头 + ON/AND + 固定列宽的格子"（用户："最开始，还在连线点击展开弹窗的条件的
 * 展示挺好的，还用那个，就是数据集做列名，然后有 ON AND，然后有对齐，能单独删条件的那个"）：
 * 一条 `ON a.x = b.y` 读起来就是一行——左边那张表的列、运算符、右边那张表的列。表名只在上一行写
 * 一次（字段下拉里再写一遍表名是噪音，两列还会被内容拉得左右晃）；列宽固定，表名才与它下面的
 * 字段框逐像素左对齐（用户："让数据集名称跟选择字段的框左对齐"）。每一行自己的垃圾桶删自己。
 *
 * 左列**只能来自左表（主表）**、右列只能来自本表：连线上两端是固定的（用户："连接线上固定左表
 * 右表"），所以条件里根本没有"别的表"可选——跨表引用那种写法请去手写 SQL。
 */
export interface ConditionTable {
  alias: string
  columns: string[]
}

export function JoinConditionRows({
  /** 左表别名（主表；表名那一行的左格）。 */
  anchorAlias,
  /** 右表别名（这条 ON 属于它；表名那一行的右格）。 */
  childAlias,
  /** 这次关联里的全部来源（别名 + 字段）。 */
  tables: allTables,
  conditions,
  /** 改一行条件（加 / 删 / 换列都从这里出去）。 */
  onChange,
  /** aria 前缀：`关联 1`。 */
  scope,
}: {
  anchorAlias: string
  childAlias: string
  tables: ConditionTable[]
  conditions: JoinCondition[]
  onChange: (conditions: JoinCondition[]) => void
  scope: string
}) {
  const child = allTables.find((t) => t.alias === childAlias) ?? null
  const anchor = allTables.find((t) => t.alias === anchorAlias) ?? null
  // 左列只能是左表（主表）的列：一条线的两端是固定的，表名在同一行的列头上写一次就够
  const leftOptions = (anchor?.columns ?? []).map((column) => ({
    value: `${anchorAlias}.${column}`,
    label: column,
  }))
  const rightOptions = (child?.columns ?? []).map((column) => ({
    value: `${childAlias}.${column}`,
    label: column,
  }))
  const patch = (index: number, next: Partial<JoinCondition>) =>
    onChange(conditions.map((c, i) => (i === index ? { ...c, ...next } : c)))

  return (
    <>
      {/* 表名那一行：与下面那行一一对应（同宽同序），所以是左对齐的列头。
          **有条件的行才显示**（用户："实际新增了，再显示表头"）——一条都没有时它是空的，
          反而让人以为下面该有什么东西。 */}
      {conditions.length > 0 && (
        <div className="cjoin__pop-tables" aria-hidden="true">
          <span className="cjoin__pop-and" />
          <span className="cjoin__pop-table" title={anchorAlias}>
            {anchorAlias}
          </span>
          <span className="cjoin__pop-op-cell" />
          <span className="cjoin__pop-table" title={childAlias}>
            {childAlias}
          </span>
          <span className="cjoin__pop-trash-cell" />
        </div>
      )}

      {conditions.map((condition, ci) => (
        <div className="cjoin__pop-cond" key={ci}>
          <span className="cjoin__pop-and">{ci === 0 ? 'ON' : 'AND'}</span>
          <Select
            value={condition.left}
            options={leftOptions}
            onChange={(v) => patch(ci, { left: v })}
            ariaLabel={`${scope} 条件 ${ci + 1} 左列`}
            placeholder="左列"
            size="sm"
            searchable
          />
          <Select
            value={condition.op}
            options={JOIN_OPS.map((op) => ({ value: op, label: op }))}
            onChange={(v) => patch(ci, { op: v })}
            ariaLabel={`${scope} 条件 ${ci + 1} 运算符`}
            size="sm"
            // 运算符只有一两个字符：不给宽度会被压到只剩箭头（用户："符号被遮住了"）
            className="cjoin__pop-op"
          />
          <Select
            value={condition.right}
            options={rightOptions}
            onChange={(v) => patch(ci, { right: v })}
            ariaLabel={`${scope} 条件 ${ci + 1} 右列`}
            placeholder="右列"
            size="sm"
            searchable
          />
          {/* 每个条件后面都有自己的垃圾桶：删哪个都行，包括第一个 */}
          <IconButton
            variant="danger"
            label={`移除 ${scope} 条件 ${ci + 1}`}
            title="删除这个条件"
            onClick={() => onChange(conditions.filter((_, i) => i !== ci))}
          >
            <Trash2 size={12} />
          </IconButton>
        </div>
      ))}
    </>
  )
}
