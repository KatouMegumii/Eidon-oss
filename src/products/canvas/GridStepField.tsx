import { useEffect, useRef, useState } from 'react'
import { NumberField } from '../../components/controls/NumberField'
import { DbIcon } from './dbIcons'
import { MenuSubmenu } from './MenuSubmenu'

/**
 * 「网格步长」那一行（用户 2026-11-10：标签靠左、**数字靠右**，hover 展开**二级 side menu**）。
 *
 * 上一版是设计稿那套：标签在上、一个占满宽的输入框在中间、下面再排一排 8/16/24/32 的方片 ——
 * 三样东西说同一件事，方片还白占一整行。现在收成一行 + 一层侧边菜单：
 *
 * ```
 * 网格步长                      24 ›
 *                          ┌──────────┐
 *                          │ 8        │
 *                          │ 16       │
 *                          │ 24     ✓ │   ← 当前那一档只在行尾落一枚勾
 *                          │ 32       │
 *                          │ 自定义    │   ← 点下去**就地变成输入框**
 *                          └──────────┘
 * ```
 *
 * 三件事的落点：
 * - 整行可 hover（不只是那个数字）：鼠标到这一行上就展开，离开就收起；
 *   点一下也能开 / 关（键盘与触摸没有 hover）。菜单是这一行的**子节点**，指针移进菜单仍算在这行里。
 * - 侧边菜单向右展开；右边放不下翻到左边、下边放不下往上挪（`useSubmenuPlacement`，与右键菜单的子菜单
 *   共用一份落位逻辑）。
 * - 档位是**单选**（`menuitemradio` + `aria-checked`）：选中的那一行**不铺底、不改字色**，
 *   只在行尾落一枚强调色的勾（与其他菜单同一档；用户 2026-11-10："选中要你刚刚做的那个样式"）。
 *   当前值不在预设里时，勾落在「自定义」那一行上 —— 它说的才是实话。
 */
export interface GridStepFieldProps {
  value: number
  /** `commit=false` = 输入过程中的预览（格线跟着变、不落库） */
  onChange: (value: number, commit: boolean) => void
  /** 侧边菜单里那排档位（与画布格线同一档：8 / 16 / 24 / 32） */
  presets: readonly number[]
  min?: number
  max?: number
}

export function GridStepField({
  value,
  onChange,
  presets,
  min = 2,
  max = 200,
}: GridStepFieldProps) {
  const [open, setOpen] = useState(false)
  /** 「自定义」被点开成输入框了 */
  const [custom, setCustom] = useState(false)

  const close = () => {
    setOpen(false)
    setCustom(false)
  }
  const pick = (v: number) => {
    onChange(v, true)
    close()
  }

  return (
    <div
      className="grid-step"
      data-open={open ? 'true' : undefined}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={close}
    >
      <span className="grid-step__label">网格步长</span>
      <button
        type="button"
        className="grid-step__value"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="网格步长"
        onClick={() => (open ? close() : setOpen(true))}
      >
        {value}
        <span className="submenu-arrow" aria-hidden="true">
          ›
        </span>
      </button>
      {open && (
        <GridStepMenu
          value={value}
          presets={presets}
          min={min}
          max={max}
          custom={custom}
          onCustom={() => setCustom(true)}
          onPick={pick}
          onPreview={(v) => onChange(v, false)}
          onClose={close}
        />
      )}
    </div>
  )
}

function GridStepMenu({
  value,
  presets,
  min,
  max,
  custom,
  onCustom,
  onPick,
  onPreview,
  onClose,
}: {
  value: number
  presets: readonly number[]
  min: number
  max: number
  custom: boolean
  onCustom: () => void
  onPick: (v: number) => void
  onPreview: (v: number) => void
  onClose: () => void
}) {
  const box = useRef<HTMLDivElement | null>(null)
  const isPreset = presets.includes(value)

  // 「自定义」点开就要能直接打字：`NumberField` 不自带 autofocus，把焦点交给里面那个 input
  useEffect(() => {
    if (custom) box.current?.querySelector('input')?.focus()
  }, [custom])

  return (
    <MenuSubmenu
      label="网格步长"
      /* Esc 只收这一层（上层的下拉还开着） */
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onClose()
        }
      }}
    >
      {presets.map((v) => (
        <button
          key={v}
          type="button"
          className="menu-item"
          role="menuitemradio"
          aria-checked={value === v}
          aria-label={String(v)}
          onClick={() => onPick(v)}
        >
          {v}
          {value === v && <DbIcon name="check" className="menu-check" />}
        </button>
      ))}
      {custom ? (
        <div className="grid-step__custom" ref={box}>
          <NumberField
            variant="panel"
            bare
            live
            value={value}
            min={min}
            max={max}
            ariaLabel="自定义步长"
            onValue={(v, commit) => (commit ? onPick(v) : onPreview(v))}
            onKeyDown={(e) => {
              // 回车提交由 `NumberField` 自己走 blur/commit，这里只管 Esc：收回到「自定义」那一行
              if (e.key === 'Escape') {
                e.stopPropagation()
                onClose()
              }
            }}
          />
        </div>
      ) : (
        <button
          type="button"
          className="menu-item"
          role="menuitemradio"
          aria-checked={!isPreset}
          aria-label="自定义"
          onClick={onCustom}
        >
          自定义
          {!isPreset && <DbIcon name="check" className="menu-check" />}
        </button>
      )}
    </MenuSubmenu>
  )
}
