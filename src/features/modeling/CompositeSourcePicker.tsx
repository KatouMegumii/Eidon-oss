import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Check, DatabasePlus } from 'lucide-react'
import { Button } from '../../components/controls/Button'
import { IconButton } from '../../components/controls/IconButton'
import { Popover } from '../../components/controls/Popover'
import { addedVersionOf, groupModelSources, type SourceGroup } from '../../lib/sourceGroups'
import type { ModelSourceOption } from '../../lib/modelApi'

/**
 * 「选择数据源」的下拉：从按钮位置弹出、搜索框固定在顶上、下面一列可滚动，
 * **已加过的打勾**（点击可勾可去）。
 *
 * 三条都是用户点名的要求，也是它跟现成 `Select` 的区别：
 * - `Select` 是单选（勾表示"当前值"），这里是**多选开关**（勾表示"已经加进来了"）；
 * - 复用 `Select` 的浮层样式与定位（共享 `Popover` + `.sel__*`），所以观感与其它下拉一致，
 *   但**没有**去改 `Select` 本身——它被到处用着，不该为一个场景长出多选语义。
 *
 * 搜索框在滚动区**外面**（`.sel__list` 才是滚动体）：滚列表时搜索框不动，
 * 不然一屏数据很长的时候，用户想换个关键词得先滚回顶部。
 *
 * **按数据集去重**（用户实测："展示每个版本是不是太冗余了，就只展示数据集名称去重就好了，
 * 默认选最新版本"）：一行 = 一份数据集，点一下就按**最新版本**加进来；要换版本在加进来
 * 卡片元信息行那个版本下拉上改（见 `JoinCanvas`）。同一份数据集已经在用哪个版本，
 * 下拉里的勾就按它显示，再点一下是把它移除。
 */

/** 数据源下拉（两种触发器：面板头部的 `+` 图标、SQL 模式来源条上的文字按钮）。 */
export function CompositeSourceAdder({
  sources,
  added,
  onToggle,
  variant = 'text',
  sideAnchorRef,
  sideTopShift,
  /** 空列表时的说明（工作区一个可加的数据集都没有时）。 */
  emptyHint = '工作区里没有可加的数据集版本',
}: {
  sources: ModelSourceOption[]
  /** 已经在用（= 打勾）的版本 id。 */
  added: string[]
  onToggle: (versionId: string) => void
  /** `text` = 带字的按钮；`icon` = 页头那类 `.iconbtn`；`tool` = 与"新建筛选/新建字段"同一档的方形工具按钮 */
  variant?: 'text' | 'icon' | 'tool'
  /** 右侧那档的定位盒子（画布左上角那组按钮的外框）：让下拉与那组按钮上对齐。 */
  sideAnchorRef?: RefObject<HTMLElement | null>
  /** 纵向微调（px）：浮层的**可见上边缘**与那组按钮的上边缘差几像素时用它对齐。 */
  sideTopShift?: number
  emptyHint?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  // 打开即聚焦搜索框（跟其它下拉一致：直接打字就能筛）
  useEffect(() => {
    if (!open) return
    const id = window.setTimeout(() => searchRef.current?.focus(), 0)
    return () => window.clearTimeout(id)
  }, [open])

  // 一行一份数据集（版本在 badge 里换），顺序与工作区读取顺序一致，不在这里重排
  const rows = useMemo(() => groupModelSources(sources), [sources])
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (q === '') return rows
    return rows.filter((g) => g.datasetName.toLowerCase().includes(q))
  }, [query, rows])

  const openPopover = () => {
    setQuery('')
    setActiveIndex(0)
    setOpen(true)
  }

  /**
   * 点一行：已经加过这份数据集 → 移除它那个版本；没加过 → 按**最新版本**加进来。
   * 不加完就关：加来源常常要连加两个，关掉反而要再点一次。
   */
  const toggle = (group: SourceGroup) => {
    const addedVersion = addedVersionOf(group, added)
    onToggle(addedVersion ? addedVersion.versionId : group.latest.versionId)
    searchRef.current?.focus()
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((i) => Math.min(i + 1, filtered.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const row = filtered[activeIndex]
      if (row) toggle(row)
    } else if (e.key === 'Escape') {
      close()
    }
  }

  return (
    <>
      {variant === 'icon' ? (
        <IconButton
          ref={buttonRef}
          label="选择数据源"
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => (open ? setOpen(false) : openPopover())}
        >
          <DatabasePlus size={13} />
        </IconButton>
      ) : (
        <Button
          ref={buttonRef}
          type="button"
          variant={variant === 'tool' ? 'tool' : undefined}
          size={variant === 'text' ? 'sm' : undefined}
          iconOnly={variant === 'tool'}
          aria-label="选择数据源"
          aria-haspopup="listbox"
          aria-expanded={open}
          title="选择数据源"
          onClick={() => (open ? setOpen(false) : openPopover())}
        >
          {/* 三种变体的图标大小/类名对齐各自的按钮档：`tool` 与"新建筛选/新建字段"同为 14px lucide */}
          <DatabasePlus
            size={variant === 'text' ? 12 : 14}
            className={variant === 'text' ? 'btn__icon' : undefined}
          />
          {/* 带字的只有默认那档；`icon` / `tool` 都是**方按钮**（icon only），塞字会把图标挤没 */}
          {variant === 'text' ? '选择数据源' : null}
        </Button>
      )}

      {/* 从点击处**往左下展开**（`align="end"`）：这两个锚点都在右上角/右端，
          往右下展开会顶到弹窗右边。宽度也夹在弹窗里，不超出那个圆角矩形。 */}
      <Popover
        anchorRef={buttonRef}
        open={open}
        onClose={() => setOpen(false)}
        side="right"
        sideAnchorRef={sideAnchorRef}
        /* 8px 不是随手写的：浮层自带一圈软阴影（`--shadow-md`），3px 的缝会被阴影糊掉，
           看上去就是"贴着/压着"（用户截图："你的缝隙嘞？"）。8px 才看得出是两块 */
        sideOffset={8}
        /* 与左上角那组**同一条顶边**（用户："右侧的选择框，也没有和左边三按钮圆角矩形顶部对齐"）。
           这里原来按"眼睛定的"往上提了 5px（-6 → -5），探针量出来 Δ顶 = -5px，也就是浮层顶边
           比那组还高 5px —— 现在归零，两块圆角面板**共用同一条上边缘**（alignment 交给布局，
           不再靠手感微调）。要再动就用 `sideTopShift`，并用探针的 `topDelta` 钉住。 */
        sideTopShift={sideTopShift ?? 0}
        minWidth={240}
        maxWidth={320}
        maxHeight={240}
        className="sel__pop sel__pop--adder"
      >
        <input
          ref={searchRef}
          className="sel__search"
          type="search"
          value={query}
          placeholder="搜索数据集"
          aria-label="搜索数据集"
          onChange={(e) => {
            setQuery(e.target.value)
            setActiveIndex(0)
          }}
          onKeyDown={onKeyDown}
        />
        <div className="sel__list" role="listbox" aria-label="选择数据源">
          {filtered.length === 0 && (
            <div className="sel__empty">{rows.length === 0 ? emptyHint : '没有匹配项'}</div>
          )}
          {filtered.map((group, i) => {
            const addedVersion = addedVersionOf(group, added)
            const on = addedVersion !== null
            return (
              <button
                key={group.key}
                type="button"
                role="option"
                aria-selected={on}
                aria-label={group.datasetName}
                title={
                  on
                    ? `${group.datasetName}（已用 ${addedVersion.versionLabel}，再点移除）`
                    : `加入 ${group.datasetName}（默认 ${group.latest.versionLabel}，加完可在版本 badge 里换）`
                }
                className={`sel__opt${i === activeIndex ? ' sel__opt--active' : ''}${
                  on ? ' sel__opt--selected' : ''
                }`}
                onPointerEnter={() => setActiveIndex(i)}
                onClick={() => toggle(group)}
              >
                <span className="sel__check" aria-hidden="true">
                  {on && <Check size={12} />}
                </span>
                <span className="sel__label">{group.datasetName}</span>
              </button>
            )
          })}
        </div>
      </Popover>
    </>
  )
}
