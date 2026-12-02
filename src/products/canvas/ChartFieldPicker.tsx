import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Input } from '../../components/controls/Input'
import { Popover } from '../../components/controls/Popover'
import { isNumericDtype } from '../../lib/displayFormat'
import { DbIcon } from './dbIcons'

/**
 * 字段列表（2026-11-20 从 `ChartFieldGroup` 抽出，筛选通道也用它）。
 *
 * 一份浮层只做一件事：**当场挑字段**。搜索框 + 一列字段行（类型标 + 名字 + 类型角标），
 * 已经在本组里的行是选中态（浅底 + 蓝图标 + 行尾勾），再点一下 = 取消选中。
 *
 * 宽度与锚点由调用方给：与卡片同宽、左缘对齐卡片（用户 2026-11-20："所有的都是歪的"）。
 * 列表**不自动关**（同一句："选完所有字段，下拉框也不要自动关"）：连点几枚是常态。
 */
export function ChartFieldPicker({
  open,
  onClose,
  anchorRef,
  width,
  title,
  ariaName,
  fields,
  isSelected,
  onChoose,
  onUnchoose,
  emptyHint,
  container,
  onPick,
  onCreate,
}: {
  open: boolean
  onClose: () => void
  /** 锚点：调用方传**整张卡**，浮层就与卡片严丝合缝。 */
  anchorRef: RefObject<HTMLElement | null>
  /** 浮层宽度（= 卡片宽度）。 */
  width?: number
  /** 标题：`添加行字段` / `更换值字段` / `按字段筛选`。 */
  title: string
  /** 浮层的无障碍名字（标题会变，读屏要的是一句稳定的"这是什么"）。 */
  ariaName?: string
  fields: PickableField[]
  /** 这一行是不是已经在用了（画描选中态）。 */
  isSelected: (name: string) => boolean
  onChoose: (name: string) => void
  onUnchoose: (name: string) => void
  /** 一个可用字段都没有时那句话。 */
  emptyHint: string
  /** 浮层挂哪儿（检查器被 portal 到产物栏）。 */
  container?: HTMLElement | null
  /** 挑完之后的副作用（筛选那组用它关掉浮层）。 */
  onPick?: (name: string) => void
  /** 有它就画列表底部的「新建字段」（自定义维度 / 指标）。 */
  onCreate?: () => void
}) {
  const [query, setQuery] = useState('')

  /**
   * 点**任何**别处都收起（2026-11-20 用户："点击除下拉框之外的任何地方应该关闭下拉框"）。
   *
   * Base UI 的"点外面"只认浮层之外 —— 而这里的锚点是**整张卡**，卡里的 ✕、别的 chip、
   * 卡身空白都算"里面"，点了不收。所以补一条：指针按下不在 `.chart-pick` 里就收；
   * 触发键（卡头 / 空态虚线行）除外 —— 它们自己管开合（再点一下收起）。
   */
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const t = e.target
      if (!(t instanceof Element)) return
      if (t.closest('.chart-pick')) return
      if (t.closest('[data-chart-picker-trigger]')) return
      closeRef.current()
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [open])

  const matched = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? fields.filter((f) => f.name.toLowerCase().includes(q)) : fields
  }, [fields, query])

  return (
    <Popover
      anchorRef={anchorRef}
      open={open}
      onClose={onClose}
      ariaLabel={ariaName ?? title}
      className="chart-pick"
      container={container ?? undefined}
      maxHeight={320}
      minWidth={width}
      maxWidth={width}
    >
      <div className="chart-pick__head">
        <span className="chart-pick__title">{title}</span>
        <button type="button" className="chart-pick__close" aria-label="关闭" onClick={onClose}>
          <DbIcon name="close" />
        </button>
      </div>
      <Input
        variant="panel"
        className="chart-pick__search"
        placeholder="搜索字段…"
        aria-label="搜索字段"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="chart-pick__list">
        {matched.length === 0 ? (
          <p className="chart-pick__empty">{query ? '没有匹配的字段' : emptyHint}</p>
        ) : (
          matched.map((f) => {
            const selected = isSelected(f.name)
            return (
              <button
                key={f.name}
                type="button"
                className={`chart-pick__item${selected ? ' is-on' : ''}`}
                title={f.name}
                aria-pressed={selected}
                onClick={() => {
                  if (selected) onUnchoose(f.name)
                  else onChoose(f.name)
                  onPick?.(f.name)
                }}
              >
                <span className="chart-pick__mark" aria-hidden="true">
                  {f.custom ? 'ƒ' : f.role === 'measure' ? '#' : 'Aa'}
                </span>
                <span className="nm">{f.name}</span>
                {selected ? (
                  <DbIcon name="check" className="chart-pick__ck" />
                ) : (
                  <span className="ty">{dtypeTag(f.dtype)}</span>
                )}
              </button>
            )
          })
        )}
      </div>
      {onCreate && (
        <button type="button" className="chart-pick__new" onClick={onCreate}>
          <DbIcon name="plus" />
          新建字段
        </button>
      )}
    </Popover>
  )
}

/** 字段的 dtype 角标：`txt` / `date` / `num`（不暴露后端 dtype 原文）。 */
function dtypeTag(dtype: string): string {
  if (isNumericDtype(dtype)) return 'num'
  if (dtype === 'date' || dtype === 'time' || dtype === 'timestamp') return 'date'
  return 'txt'
}

/** 可挑的字段：名字 + dtype + 角色。 */
export interface PickableField {
  name: string
  dtype: string
  role: 'dimension' | 'measure'
  /** 计算字段（自定义维度 / 指标）：类型标画 `ƒ`，两种通道都能放。 */
  custom?: boolean
}
