/**
 * 一组过程行（照 DSH 的 `ChatGroupSeat`）。
 *
 * 一个组 = 组头 + 组体：
 * - 组头读摘要（见 `StepProcessHeader`），点一下收起/展开这一组；
 * - 组体里是**成员自己的行**（思考行 + 工具卡片），组只是外壳 —— 所以工具卡片
 *   点开看细节的行为完全不变。
 * - 组体超过 400px（或半屏）就在组里滚，上下各一道 24px 渐隐（DSH 同款）。
 * - 收起用 `hidden`（挂载保留），不是卸载：滚动位置与卡片展开状态都还在。
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { StepDisplayPolicy } from '../../lib/ai/stepDisplay'
import {
  headerActivity,
  processTitle,
  reasoningDetail,
  runningLabel,
  type GroupMember,
  type StepSummary,
} from '../../lib/ai/processGroups'
import type { ProcessGroupInfo } from '../../lib/ai/transcriptFlow'
import { MarkdownBody } from './MarkdownBody'
import { StepProcessHeader } from './StepProcessHeader'
import { ToolCard } from './ToolCard'
import { DisclosureRow, StateDot } from './transcriptPrimitives'
import { prefersReducedMotion } from '../../lib/anim'

/** 运行中的组头至少停留这么久再换文案 —— 否则流式时每个工具都会闪一下。 */
const TITLE_MINIMUM_MS = 150

/** 开合过渡时长（DSH 的 0.16s）。 */
const COLLAPSE_MS = 160

interface LiveTitle {
  activity: StepSummary['running']
  detail: string
  preparing: boolean
}

const sameTitle = (left: LiveTitle, right: LiveTitle) =>
  left.activity === right.activity &&
  left.detail === right.detail &&
  left.preparing === right.preparing

/**
 * 运行中组头的粘滞。
 *
 * 只在**运行中**生效：完成态的标题是确定的，不该被延迟。
 */
function useStableLiveTitle(desired: LiveTitle, active: boolean): LiveTitle {
  const { activity, detail, preparing } = desired
  const [shown, setShown] = useState(desired)
  const shownRef = useRef(desired)
  const desiredRef = useRef(desired)
  const shownAtRef = useRef(Date.now())

  useEffect(() => {
    const next: LiveTitle = { activity, detail, preparing }
    desiredRef.current = next
    if (!active || sameTitle(shownRef.current, next)) return
    const commit = () => {
      const latest = desiredRef.current
      shownRef.current = latest
      shownAtRef.current = Date.now()
      setShown(latest)
    }
    const remaining = TITLE_MINIMUM_MS - (Date.now() - shownAtRef.current)
    if (remaining <= 0) {
      commit()
      return
    }
    const timer = window.setTimeout(commit, remaining)
    return () => window.clearTimeout(timer)
  }, [active, activity, detail, preparing])

  return active ? shown : desired
}

/**
 * 组体的滚动几何：上下渐隐 + **跟随底部**（照 DSH 的 `useProcessScroll`）。
 *
 * 三条规则：
 *   · 读者在底部 ⇒ 内容长出来时自动贴底（工具循环跑起来才看得见最新一行）；
 *   · 读者往上滚 ⇒ 立刻停止跟随，不被拽回去；
 *   · 滚回底部 ⇒ 恢复跟随。
 *
 * `ResizeObserver` 盯的是**内容**不是容器：容器高度被 400px 上限钉住，
 * 工具卡片展开 / 图片加载这类"内容长高"只有内容那侧报得出来。
 */
function useGroupBody(open: boolean, signature: number) {
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const followingRef = useRef(true)
  const [edges, setEdges] = useState({ up: false, down: false })

  const measure = useCallback(() => {
    const element = bodyRef.current
    if (element === null) return
    const up = element.scrollTop > 1
    const down = element.scrollTop + element.clientHeight < element.scrollHeight - 1
    setEdges((previous) => (previous.up === up && previous.down === down ? previous : { up, down }))
    // 离开了底部 = 读者自己在看别处，别再把他拽回底。
    followingRef.current = !down
  }, [])

  /** 贴底并**保持**跟随（`scrollTop` 没变化时不会触发 scroll 事件）。 */
  const toBottom = useCallback(() => {
    const element = bodyRef.current
    if (element !== null) element.scrollTop = element.scrollHeight
    followingRef.current = true
  }, [])

  useEffect(() => {
    const content = contentRef.current
    if (content === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (!open) return
      // 先记住"长高之前"的跟随意图：`measure()` 会因为长高而把它算成离底。
      const following = followingRef.current
      measure()
      if (following) toBottom()
    })
    observer.observe(content)
    return () => observer.disconnect()
  }, [measure, toBottom, open])

  useEffect(() => {
    if (open) measure()
  }, [open, signature, measure])

  return { bodyRef, contentRef, edges, measure, toBottom, followingRef }
}

/** 思考那一行的摘要：取首句，去掉标题井号 / 加粗 / 行内代码（一行纯文本）。 */
function summarizeThinking(text: string): string {
  const line = text.split('\n').find((value) => value.trim().length > 0) ?? ''
  return line
    .trim()
    .replace(/^#{1,6}\s*/, '')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .slice(0, 80)
}

/** 思考成员行：标题固定「思考」，收起时露首行（是否露由档位决定）。 */
function ReasoningMemberRow({ member, preview }: { member: GroupMember; preview: boolean }) {
  const [open, setOpen] = useState(false)
  const running = member.preparing
  // 运行中取"最后一段已完成段落"的首行（第一行早就过时了），跑完取第一行。
  const summary = running ? reasoningDetail(member.text) : summarizeThinking(member.text)
  // 照 DSH：**运行中**一律给预览，跑完才归档位管（简洁档不给）。
  const showPreview = (running || preview) && summary !== ''

  return (
    <DisclosureRow
      leading={<StateDot state={running ? 'ongoing' : 'idle'} />}
      title="思考"
      collapsedContent={showPreview ? summary : undefined}
      expanded={open}
      onToggle={() => setOpen((value) => !value)}
      running={running}
    >
      <div className="ai-thinking__body">
        <MarkdownBody text={member.text} variant="compact" />
      </div>
    </DisclosureRow>
  )
}

export function ProcessGroup({
  group,
  policy,
}: {
  group: ProcessGroupInfo
  policy: StepDisplayPolicy
}) {
  const [open, setOpen] = useState(false)
  const bodyId = useId()
  const { summary, closed } = group
  const grouped = group.grouped

  const live = useStableLiveTitle(
    {
      activity: summary.running,
      detail: summary.runningDetail,
      preparing: summary.preparing,
    },
    !closed,
  )

  const label = closed ? processTitle(summary) : runningLabel(summary)
  const detail = !closed && policy.liveProcessDetail ? live.detail : ''
  const collapsed = grouped && !open
  const { bodyRef, contentRef, edges, measure, toBottom, followingRef } = useGroupBody(
    !collapsed,
    group.members.length,
  )

  /**
   * 开合过渡（照 DSH 的 0.16s）：收起/展开走一段高度动画，reduced-motion 下直切。
   *
   * 做法是"给显式高度"：展开从 0 到 `min(内容高, 上限)`，落定后把内联高度清掉，
   * 交回 CSS 的 `max-height`；收起反过来，结束后才真正 `hidden`。
   * 不这么做的话，`auto` 高度的过渡在浏览器里是不生效的。
   */
  const [visible, setVisible] = useState(!grouped || open)
  const [height, setHeight] = useState<number | null>(null)
  const firstRun = useRef(true)
  const frameRef = useRef<number | null>(null)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    if (!grouped) {
      setVisible(true)
      setHeight(null)
      return
    }
    // 首次挂载不做动画（初始就是它该有的样子）。
    if (firstRun.current) {
      firstRun.current = false
      setVisible(open)
      return
    }
    const element = bodyRef.current
    if (element === null) return

    const reduce = prefersReducedMotion()
    if (open) {
      setVisible(true)
      if (reduce) {
        setHeight(null)
        return
      }
      setHeight(0)
      // 两帧：先让"高度 0 + 可见"落地，再改成目标高度，过渡才有起点。
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = requestAnimationFrame(() => {
          const current = bodyRef.current
          if (current === null) return
          const cap = Number.parseFloat(getComputedStyle(current).maxHeight)
          setHeight(
            Math.min(current.scrollHeight, Number.isFinite(cap) ? cap : current.scrollHeight),
          )
        })
      })
      timerRef.current = window.setTimeout(() => setHeight(null), COLLAPSE_MS + 40)
    } else {
      if (reduce) {
        setVisible(false)
        setHeight(null)
        return
      }
      setHeight(element.clientHeight)
      frameRef.current = requestAnimationFrame(() => setHeight(0))
      timerRef.current = window.setTimeout(() => {
        setVisible(false)
        setHeight(null)
      }, COLLAPSE_MS + 40)
    }

    return () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [open, grouped, bodyRef])

  /**
   * 展开时落到哪一端（照 DSH）：跑着的组落到**底部**（最新那一行），
   * 已完成的组回到顶部（从头读）。
   */
  const pendingScrollRef = useRef<'top' | 'bottom' | null>(null)
  useLayoutEffect(() => {
    const target = pendingScrollRef.current
    if (target === null) return
    pendingScrollRef.current = null
    const element = bodyRef.current
    if (element === null) return
    if (target === 'bottom') {
      toBottom()
    } else {
      element.scrollTop = 0
      followingRef.current = false
    }
    measure()
  }, [open, bodyRef, measure, toBottom, followingRef])

  const toggle = useCallback(() => {
    if (!open) pendingScrollRef.current = closed ? 'top' : 'bottom'
    setOpen((value) => !value)
  }, [closed, open])

  return (
    <div
      className={`step-group${grouped ? '' : ' step-group--flat'}`}
      data-step-group={group.id}
      data-turn={group.turnId}
    >
      <StepProcessHeader
        activity={headerActivity(summary, closed)}
        label={label}
        detail={detail}
        open={open}
        running={!closed}
        grouped={grouped}
        bodyId={bodyId}
        onToggle={toggle}
      />
      <div
        id={bodyId}
        ref={bodyRef}
        hidden={!visible}
        style={height === null ? undefined : { height, overflow: 'hidden' }}
        role="group"
        className="step-group__body"
        data-scroll-up={edges.up ? 'true' : undefined}
        data-scroll-down={edges.down ? 'true' : undefined}
        onScroll={measure}
      >
        <div className="step-group__content" ref={contentRef}>
          {group.members.map((member) =>
            member.kind === 'tool' && member.tool !== undefined ? (
              <ToolCard key={`${member.itemId}:${member.blockIndex}`} tool={member.tool} />
            ) : (
              <ReasoningMemberRow
                key={`${member.itemId}:${member.blockIndex}`}
                member={member}
                preview={policy.settledReasoningPreview}
              />
            ),
          )}
        </div>
      </div>
    </div>
  )
}
