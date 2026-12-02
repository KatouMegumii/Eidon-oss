/**
 * 对话区的三个原语（P7 · 按 DSH 的结构重搭）。
 *
 * 这三个是 DSH 对话界面的骨架，我按它的**结构与行为**搬过来，但把尺寸收进 Eidon 的
 * 4px 网格、颜色与字体走 Eidon 的 token（DSH 用 6/9/14px 这类不在网格上的值）。
 *
 * 为什么值得单独成文件：它们都不是"某个工具的结果长什么样"，而是**所有轮次共用**
 * 的读法 —— 一行一行的状态、折叠、进行中。之前我把这些混在 AgentWindow 里，
 * 于是"对话"看起来像一堆卡片，而不是一条逐轮的记录。
 */
import { type ReactNode } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'

export type DotState = 'idle' | 'ongoing' | 'done' | 'warning' | 'error'

/**
 * 一枚状态点。
 *
 * 实心状态占**固定 10px 槽位**、只画 6px 的 currentColor 芯 —— 槽位固定是为了
 * 让同一列的标题永远对齐（DSH 的做法）；"进行中"是唯一非圆点的状态，一枚 14px 转圈。
 */
export function StateDot({ state }: { state: DotState }) {
  if (state === 'ongoing') {
    return (
      <svg className="dot-spin" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <circle className="dot-spin__track" cx="12" cy="12" r="9.5" />
        <circle className="dot-spin__arc" cx="12" cy="12" r="9.5" />
      </svg>
    )
  }
  return <span className="dot" data-state={state} aria-hidden="true" />
}

/**
 * 思考/运行中的微光。
 *
 * 真内容照常渲染（可选、可访问），另叠一份惰性副本被一条 105° 渐变扫过 ——
 * 所以**文字本身不变**，只是被扫亮，比"三个点"更像"它正在写"。
 * 底层文字保持调用方的颜色，只有副本取微光色。
 */
export function TextShimmer({ children, active }: { children: ReactNode; active: boolean }) {
  if (!active) return <>{children}</>
  return (
    <span className="shimmer">
      <span className="shimmer__content">{children}</span>
      <span className="shimmer__sweep" aria-hidden="true">
        <span className="shimmer__sweep-inner">{children}</span>
      </span>
    </span>
  )
}

/**
 * 一行可折叠的记录（照 DSH 的 DisclosureRow）。
 *
 * 左侧 16px 槽位：常态是调用方给的状态点，hover / 键盘聚焦时**原地**换成箭头；
 * 展开时一直显示箭头。标题 13/24，摘要 13/20 省略；两者中间一枚 2px 分隔点。
 * 折叠内容与标题并排放在同一个微光里，所以运行中它们一起被扫亮。
 */
export function DisclosureRow({
  leading,
  title,
  collapsedContent,
  trailing,
  expanded,
  onToggle,
  running = false,
  tone,
  children,
}: {
  leading: ReactNode
  title: ReactNode
  collapsedContent?: ReactNode
  trailing?: ReactNode
  expanded: boolean
  onToggle: () => void
  running?: boolean
  /** 摘要的语义色：工具失败时整段摘要变红（DSH 的 `errorSummary`）。 */
  tone?: 'error' | 'warning'
  children?: ReactNode
}) {
  return (
    <div className="drow">
      <button
        type="button"
        className="drow__head"
        aria-expanded={expanded}
        data-tone={tone}
        onClick={onToggle}
      >
        <span className="drow__leading">
          <span className="drow__icon-idle">{leading}</span>
          <span className="drow__chevron">
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </span>
        </span>
        <TextShimmer active={running}>
          <span className="drow__label">
            <span className="drow__title">{title}</span>
            {collapsedContent && (
              <>
                <span className="drow__sep" aria-hidden="true" />
                <span className="drow__collapsed">{collapsedContent}</span>
              </>
            )}
          </span>
        </TextShimmer>
        <span className="drow__spacer" />
        {trailing && <span className="drow__trailing">{trailing}</span>}
      </button>
      {expanded && children && <div className="drow__body">{children}</div>}
    </div>
  )
}
