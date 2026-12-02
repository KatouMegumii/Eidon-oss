import { useMemo, useRef, useState } from 'react'
import { ChartFieldChip } from './ChartFieldChip'
import { ChartFieldPicker, type PickableField } from './ChartFieldPicker'
import { aggsFor } from './chartFieldOptions'
import { DbIcon, type DbIconName } from './dbIcons'

export type { PickableField }

/**
 * 图表右栏的一组字段（2026-11-20 第三版：一根通道可以放多个字段）。
 *
 * 结构照 BI 的分组卡：**一张卡一组**，卡头 = 图标 + 名称 + 角色提示 + ＋，卡身 = 字段 chip 列表。
 * 通道是数组——行里可以叠多个分组维度、列里可以叠多个系列维度、值里可以放多个指标；
 * chip 的拖动把手因此有真实语义（行维度的嵌套顺序 / 系列顺序 / 图例顺序）。
 *
 * 字段列表（浮层）已抽到 `ChartFieldPicker`：筛选通道用的是同一份，只是单选。
 */

/** 三条通道的键：行 / 列 = 维度，值 = 指标（筛选有自己的一组，见 `ChartFilterGroup`）。 */
export type FieldChannel = 'rows' | 'cols' | 'values'

/** 一枚已选字段：维度只有名字，指标多一个聚合。 */
export interface FieldItem {
  name: string
  agg?: string
}

const GROUP_ICON: Record<FieldChannel, DbIconName> = {
  rows: 'rows',
  cols: 'columns',
  values: 'sigma',
}

const EMPTY_LABEL: Record<FieldChannel, string> = {
  rows: '添加维度',
  cols: '添加维度',
  values: '添加指标',
}

export function ChartFieldGroup({
  channel,
  role,
  label,
  fields,
  items,
  usedNames,
  dragging,
  dropIndex,
  onGripDown,
  onAdd,
  onReplace,
  onRemove,
  onAgg,
  onCreate,
  onEditCustom,
}: {
  channel: FieldChannel
  /** 这一组放哪种角色：行 / 列 = 维度，值 = 度量。 */
  role: 'dimension' | 'measure'
  /** 行 / 列 / 值 */
  label: string
  fields: PickableField[]
  items: FieldItem[]
  /** 这个通道（含同一角色的兄弟通道）里已经用掉的字段名：列表里标「已添加」。 */
  usedNames: string[]
  /** 正在被拖的字段名（跨组共用一份）。 */
  dragging: string | null
  /** 插入位（0..items.length）：宿主算出来的落点，这一组据此画那根强调色短线。 */
  dropIndex: number | null
  /** 拖动把手按下（手势在宿主：`useChartChipDrag`）。 */
  onGripDown: (e: React.PointerEvent, name: string) => void
  onAdd: (name: string) => void
  onReplace: (index: number, name: string) => void
  onRemove: (index: number) => void
  onAgg: (index: number, agg: string) => void
  /** 字段列表底部的「新建字段」（自定义维度 / 指标）。 */
  onCreate?: () => void
  /** 点计算字段的名字 = 编辑它的定义（换字段这一套对它没意义）。 */
  onEditCustom?: (name: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [replaceIndex, setReplaceIndex] = useState<number | null>(null)
  /**
   * 浮层挂哪儿：**最近的 `.dash`**（检查器被 portal 到产物栏，`[data-product]` 在另一棵子树里）。
   */
  const [portal, setPortal] = useState<HTMLElement | null>(null)
  const sectionRef = useRef<HTMLElement>(null)
  const [cardWidth, setCardWidth] = useState<number | undefined>(undefined)

  // 计算字段两种角色都能用（它就是"表里多了一列"）：行 / 列 / 值的候选里都在。
  const candidates = useMemo(
    () => fields.filter((f) => f.role === role || f.custom),
    [fields, role],
  )

  /**
   * 开字段列表。**锚点永远是那张卡**（`sectionRef`），不是卡头、也不是某一枚 chip：
   * 浮层左右缘与卡片严丝合缝；落在**卡片下方**，不压住卡里的 chip；
   * 宽度取卡片宽度。浮层**不自动关**：列表要能原地连续点。
   */
  const openPicker = (replaceAt: number | null) => {
    const card = sectionRef.current
    if (!card) return
    setPortal(card.closest<HTMLElement>('.dash'))
    // 每张卡的宽度随面板变（滚动条一出现就窄一档），所以打开那一刻量一次
    setCardWidth(Math.round(card.getBoundingClientRect().width))
    setReplaceIndex(replaceAt)
    setOpen(true)
  }

  /**
   * 加一枚 / 换一枚。**不关浮层、不清搜索词**：连着挑几个字段是常态。
   */
  const choose = (name: string) => {
    if (replaceIndex !== null) onReplace(replaceIndex, name)
    else onAdd(name)
  }
  /** 再点一下已选中的那一枚 = 取消选中（从这一组移除），浮层照样开着。 */
  const unselect = (name: string) => {
    const index = items.findIndex((it) => it.name === name)
    if (index >= 0) onRemove(index)
  }

  const replacing = replaceIndex !== null ? items[replaceIndex]?.name : undefined
  /** 列表里"已经在用"的判定：换字段时，被换的那一枚也算选中。 */
  const isSelected = (name: string) => {
    if (name === replacing) return true
    return usedNames.includes(name)
  }

  return (
    <section ref={sectionRef} className="chart-group" data-channel={channel}>
      <button
        type="button"
        className="chart-group__head"
        aria-label={`添加${label}字段`}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-chart-picker-trigger=""
        onClick={() => (open ? setOpen(false) : openPicker(null))}
      >
        <DbIcon name={GROUP_ICON[channel]} className="chart-group__icon" />
        <span className="chart-group__label">{label}</span>
        <span className="chart-group__plus" aria-hidden="true">
          <DbIcon name="plus" />
        </span>
      </button>

      <div className="chart-group__body">
        {items.length > 0 ? (
          <div className="chart-group__list">
            {items.map((item, index) => (
              <div
                key={item.name}
                className={`chart-group__slot${dropIndex === index ? ' is-before' : ''}${
                  dropIndex === items.length && index === items.length - 1 ? ' is-after' : ''
                }`}
              >
                <ChartFieldChip
                  name={item.name}
                  role={role}
                  label={label}
                  custom={fields.find((f) => f.name === item.name)?.custom}
                  agg={item.agg}
                  aggs={role === 'measure' ? aggsFor(dtypeOf(fields, item.name)) : undefined}
                  dragging={dragging === item.name}
                  onAgg={(agg) => onAgg(index, agg)}
                  onRemove={() => onRemove(index)}
                  onSwap={() => {
                    const custom = fields.find((f) => f.name === item.name)?.custom
                    if (custom && onEditCustom) onEditCustom(item.name)
                    else openPicker(index)
                  }}
                  onGripDown={(e) => onGripDown(e, item.name)}
                />
              </div>
            ))}
          </div>
        ) : (
          <button
            type="button"
            className="chart-group__empty"
            aria-label={`选择${label}字段`}
            aria-haspopup="dialog"
            aria-expanded={open}
            data-chart-picker-trigger=""
            onClick={() => (open ? setOpen(false) : openPicker(null))}
          >
            <DbIcon name="plus" />
            {EMPTY_LABEL[channel]}
          </button>
        )}
      </div>

      <ChartFieldPicker
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={sectionRef}
        width={cardWidth}
        title={`${replaceIndex !== null ? '更换' : '添加'}${label}字段`}
        ariaName={`选择${label}字段`}
        fields={candidates}
        isSelected={isSelected}
        onChoose={choose}
        onUnchoose={unselect}
        emptyHint={`这份数据集还没有${role === 'measure' ? '度量' : '维度'}`}
        container={portal}
        onCreate={
          onCreate
            ? () => {
                // 去开弹窗了，列表先收起（两层的焦点/遮罩别叠在一起）
                setOpen(false)
                onCreate()
              }
            : undefined
        }
      />
    </section>
  )
}

/** 字段的 dtype（数据集换了版本、字段没了就给空串）。 */
function dtypeOf(fields: PickableField[], name: string): string {
  return fields.find((f) => f.name === name)?.dtype ?? ''
}
