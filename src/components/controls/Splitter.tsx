import { useState } from 'react'
import { useSplitter } from '../../hooks/useSplitter'
import styles from './Splitter.module.css'

/**
 * 拖动条原语（2026-11-03，设计系统 §10 的 C 档：先组件化，才能模块化）。
 *
 * 为什么要有这个组件：`.splitbar` 是唯一"跨组件、却又必须只有一份"的样式 ——
 * 它有伪元素命中带（`::after`/`::before` 11px）和后代规则，CSS Modules 的 `composes:`
 * 搬不动这些，所以只有两条路：保持一份共享类，或者变成组件。2026-11-03 之前是**两条都在跑**：
 * 六个文件各自写 `className="splitbar splitbar--col"` + 自己接 hook 的四个 handler，
 * 其中两处（插件的查询与报表导入）还各自手写 pointer 监听 + `lockDrag`。
 * 结果就是同一根分割条有四种实现，手感靠人记。
 *
 * 现在的分工：
 * - **手势**在 `hooks/useSplitter`（轴向语义、指针捕获、整窗锁、键盘）—— 一份；
 * - **标记与状态**在这里（`role=separator` / `aria-*` / `--on` / 静态缝）—— 一份；
 * - **夹取**留在调用方（边界跟布局有关，不归原语管）。
 *
 * 样式在同目录的 `Splitter.module.css`（2026-11-03 归位），类名是哈希的：
 * 调用方要定位/隐藏就用 `className` 挂自己的类；代码要认出"点在分割条上"就查 `[data-splitter]`
 * （两种变体都带），别按类名找。
 * 整窗拖动锁（`body.is-dragging-*`）仍留在 `styles/controls.css`：那些页面不一定渲染 Splitter。
 */

type Axis = 'row' | 'col'

/**
 * 手势配置：**怎么拖**归原语、**宽度怎么变**归页面（夹取与上限来自各自的布局）。
 * 单独导出是因为 `useDatasetDetail` 这类 hook 要"只产出配置、由页面负责渲染"。
 */
export interface SplitterGesture {
  axis: Axis
  /** 当前值（像素）：拖动起点与键盘步进都从它算 */
  value: number
  /** 已夹取过的 setter */
  onChange: (next: number) => void
  /** `End` 的落点，也是夹取下界 */
  min: number
  /** `Home` 的落点（调用方按自己的布局给：行高给上限、列宽给默认宽） */
  homeValue: number
  /** 键盘一步 */
  step: number
  /** 条在自己那一栏的**右/下边缘**时打开（方向整体反过来） */
  invert?: boolean
  /** 拖动开始/结束（宿主若还要用它画别的东西，比如整块的拖动光标） */
  onDraggingChange?: (dragging: boolean) => void
  /** 一帧最多一次 `onChange`：拖动要重渲染大面板时打开（见 `hooks/useSplitter`） */
  coalesce?: boolean
}

export interface InteractiveSplitterProps extends SplitterGesture {
  variant?: 'interactive'
  /** 无障碍名（必填：`role=separator` 没有名字就是裸的） */
  label: string
  /** 原生 title，说明拖法与快捷键 */
  title?: string
  /** 模块自有的定位/修饰类（`.cwork__splitter` 这类） */
  className?: string
  onDoubleClick?: () => void
  /** `aria-valuemax`：上限由布局算，原语不替调用方猜 */
  ariaValueMax?: number
}

export interface StaticSplitterProps {
  /** 不可拖的固定缝：只留 1px 边界，没有命中带、没有光标（画布两侧栏） */
  variant: 'static'
  axis: Axis
  className?: string
}

export type SplitterProps = InteractiveSplitterProps | StaticSplitterProps

function cx(...parts: Array<string | false | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

/** 轴向 → 模块类名（写死映射，别拼字符串：拼错了是 `undefined`，静默掉样式）。 */
const AXIS_CLASS: Record<Axis, string> = { row: styles.splitbarRow, col: styles.splitbarCol }

export function Splitter(props: SplitterProps) {
  // 静态缝没有手势，不调用任何 hook —— 于是分叉在这里、不走"条件调用 hook"那条错路
  if (props.variant === 'static') {
    return (
      <div
        className={cx(
          styles.splitbar,
          AXIS_CLASS[props.axis],
          styles.splitbarStatic,
          props.className,
        )}
        aria-hidden="true"
        data-splitter=""
      />
    )
  }
  return <InteractiveSplitter {...props} />
}

function InteractiveSplitter({
  axis,
  value,
  onChange,
  min,
  homeValue,
  step,
  invert,
  onDraggingChange,
  coalesce,
  label,
  title,
  className,
  onDoubleClick,
  ariaValueMax,
}: InteractiveSplitterProps) {
  const [dragging, setDragging] = useState(false)
  const gesture = useSplitter({
    axis,
    value,
    onChange,
    min,
    homeValue,
    step,
    invert,
    coalesce,
    onDraggingChange: (on) => {
      setDragging(on)
      onDraggingChange?.(on)
    },
  })

  return (
    <div
      className={cx(styles.splitbar, AXIS_CLASS[axis], dragging && styles.splitbarOn, className)}
      role="separator"
      data-splitter=""
      aria-orientation={axis === 'row' ? 'horizontal' : 'vertical'}
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={ariaValueMax}
      tabIndex={0}
      title={title}
      onPointerDown={gesture.onPointerDown}
      onPointerMove={gesture.onPointerMove}
      onPointerUp={gesture.onPointerUp}
      // 指针被系统抢走（触摸/笔、或拖到别处被取消）时也要收尾：
      // 少了这条，`--on` 与整窗 `user-select:none` 会一直挂着。
      onPointerCancel={gesture.onPointerUp}
      onKeyDown={gesture.onKeyDown}
      onDoubleClick={onDoubleClick}
    />
  )
}
