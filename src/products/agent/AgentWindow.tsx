/**
 * The AI assistant window (P7).
 *
 * Deliberately **non-modal**: no scrim, no focus trap, clicking outside does not
 * close it. An agent run can take minutes, and what it produces lands on the
 * canvas behind this window — so it must be possible to watch the canvas, or
 * keep working, while a run is in flight. Closing the window does not cancel
 * anything; `stop` does.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useAgentStore } from '../../store/agentStore'
import { AGENT_MODES, MODE_LABEL, type AgentMode } from '../../lib/ai/modes'
import { appNavigate } from '../../lib/bridges'
import { ROUTES } from '../../lib/routeUtils'
import { RunningStatus } from './RunningStatus'
import { TurnProcessHeader } from './TurnProcessHeader'
import type { TurnProcessInfo } from '../../lib/ai/transcriptFlow'
import { ProcessGroup } from './ProcessGroup'
import { ConversationWidthHandle } from './ConversationWidthHandle'
import {
  COMPOSER_ICON_ROW_MAX_WIDTH,
  readWidthPreference,
  resolveContentWidth,
  writeWidthPreference,
} from '../../lib/ai/conversationWidth'
import { ConversationSkeleton } from '../../components/states/ConversationSkeleton'
import { TrajectoryPanel } from './TrajectoryPanel'
import { TurnRail } from './TurnRail'
import { buildTurnMarks, TURN_RAIL_MIN_WIDTH } from '../../lib/ai/turnRail'
import { publishTurnNav, resetTurnNav, scrollTurnIntoView } from '../../lib/ai/turnNav'
import { QueueDock } from './QueueDock'
import { ComposerDock } from './ComposerDock'
import { AnswerBubble } from './AnswerBubble'
import { ConversationStats } from './ConversationStats'
import { coverPageStart, previousPageStart, tailPageStart } from '../../lib/ai/historyWindow'
import {
  ChevronDown,
  CircleDashed,
  FolderOpen,
  Plus,
  ShieldCheck,
  UserCheck,
  View,
} from 'lucide-react'
import { useProjects } from '../../hooks/useProjects'
import { agentProduct } from './manifest'
import { COMMANDS, runCommand } from '../../lib/commands'
import { ModelPicker } from './ModelPicker'
import { AssistantMessage, ErrorRow, UserMessage } from './MessageRow'
import { useAgentComposer } from './useAgentComposer'
import { ComposerInput } from './ComposerInput'
import { ChoiceMenu } from './ChoiceMenu'
import { ComposerAttach } from './ComposerAttach'
import { EidonMark } from '../../components/icons/EidonMark'
import type { PatchChangeView } from '../../lib/ai/toolViews'
import { asPatchView } from '../../lib/ai/toolViews'
import { useTurnFlow } from './useTurnFlow'
import { useColumnWidth } from './useColumnWidth'
import { useReadingAnchor } from './useReadingAnchor'
import { useRevealedMessage } from './useRevealedMessage'
import { useStepDisplayPolicy } from '../../store/stepDisplayStore'
import { prefersReducedMotion } from '../../lib/anim'

/** 自主档位的图标（用户 2026-10-20）：只读 = view，需批准 = user-check，
    完全权限 = shield-check 且**红色**（它是唯一"不再拦你"的一档）。 */
function ModeIcon({ mode, size = 14 }: { mode: AgentMode; size?: number }) {
  if (mode === 'readonly') return <View size={size} aria-hidden="true" />
  if (mode === 'plan') return <CircleDashed size={size} aria-hidden="true" />
  if (mode === 'approve') return <UserCheck size={size} aria-hidden="true" />
  return <ShieldCheck size={size} className="agent__mode-icon--danger" aria-hidden="true" />
}

/** 轨道收起时不给梯子（宽栏的导航是右侧那条轨道，不必白算一遍）。 */
const NO_MARKS: readonly never[] = []

/** 目标轮还没挂进正文时最多等几帧（与轨道那边同一个上限：约 130ms）。 */
const JUMP_RETRY_FRAMES = 8

/**
 * 对话界面。
 *
 * 用户 2026-10-19 定："会话我不希望是弹窗了，就直接在主视区显示" ——
 * 于是它是主视区里的一个页面（`/chat`），外壳（侧栏 + 顶栏）由 `AppShell` 提供。
 *
 * 这里曾经还有一套"浮窗"皮肤（定位/拖拽/缩放/最小化/关闭 + localStorage 记忆），
 * 浮窗退场后那套已经无人调用，2026-10-19 一并删掉。
 */
export interface AgentWindowProps {
  /**
   * 主视区看哪一屏：`trajectory` = 轨迹（顶栏那枚 `Route` 图标切换），默认是对话。
   * 状态由 `ConversationPage` 管 —— 页面卸载就复位，不会带着"上一段的轨迹"回来。
   */
  panel?: 'none' | 'trajectory'
  /**
   * 从某一轮分叉出一段新对话：`itemIndex` 是那一轮最后一条助手消息在 transcript 里的下标。
   * 导航由页面做（这里只把点击透下去，见 `ConversationPage`）。
   */
  onBranch?: (itemIndex: number) => void
}

/**
 * 输入框长高的上限（px）。
 *
 * DSH 的 `--dsh-composer-text-max-height: 336px`（`.ST7X_W_composerSeat`），
 * 输入区先按内容长高，**超过 336 才在框里滚**。之前 Eidon 固定 `rows={1}`、
 * 从不改高度，所以内容一多就在一行高的框里滚（用户 2026-10-20）。
 */
const INPUT_MAX_HEIGHT = 336

/** 还没有任何一轮时的落点：只写"这是什么地方"，不铺能力清单、不做建议卡片。 */
function AgentHero() {
  return (
    <div className="agent__hero">
      {/* 标志 + 标题是一组：E 在左、文字在右（用户 2026-10-19）。
          标志与侧栏品牌位共用 `EidonMark`，不各画一份。 */}
      <div className="agent__hero-lockup">
        <span className="agent__hero-mark" aria-hidden="true">
          <EidonMark size={26} />
        </span>
        <p className="agent__hero-title">见微知著</p>
      </div>
    </div>
  )
}

/** 确认卡片：会改东西的工具在真正执行前停在这里等用户点头。 */
/** 轮级组头（「已完成，用时 …」）：把一长串 props 收成一行调用。 */
function TurnHeaderRow({
  info,
  collapsed,
  onToggle,
}: {
  info: TurnProcessInfo
  collapsed: boolean
  onToggle: () => void
}) {
  return (
    <TurnProcessHeader
      durationMs={info.durationMs}
      collapsed={collapsed}
      failed={info.failed}
      stopped={info.stopped}
      collapsible={info.hasProcess}
      onToggle={onToggle}
    />
  )
}

/**
 * 新会话的项目选择。
 *
 * 已经在项目里的会话**不显示这行**：归属在创建时就定了（迁移 046），
 * 摆一个禁用/不可改的项目名只是噪音（用户 2026-10-19）。
 */
function SessionProjectPicker({
  sessionId,
  sessionProjectId,
  projects,
  onChange,
}: {
  sessionId: string | null
  sessionProjectId: string | null
  projects: Array<{ id: string; name: string }>
  onChange: (projectId: string | null) => void
}) {
  if (sessionId !== null && sessionProjectId !== null) return null

  return (
    <div
      className="agent__card-top"
      /* 没选项目时这条控件退回次级色（见 `.agent__card-top[data-empty]`）。 */
      data-empty={sessionProjectId === null ? 'true' : undefined}
    >
      {/* 项目也用同一枚 ChoiceMenu —— 原生 select 的默认长相跟旁边哪一件都不一样
          （用户 2026-10-19 第三次点到）。已落库的会话不许改归属，所以那时禁用。
          文件夹图标走 `icon` 进按钮里，hover 的底色才会把图标和文字一起罩住。 */}
      <ChoiceMenu
        label="项目"
        icon={<FolderOpen size={13} strokeWidth={1.8} />}
        direction="down"
        value={sessionProjectId ?? ''}
        disabled={sessionId !== null}
        placeholder="选择项目"
        menuClassName="agent__picker-menu--projects"
        options={projects.map((p) => ({
          value: p.id,
          label: p.name,
          icon: <FolderOpen size={13} strokeWidth={1.8} />,
        }))}
        footer={(close) => (
          <button
            type="button"
            className="sel__opt sel__opt--add"
            onClick={() => {
              close()
              runCommand(COMMANDS.createProject)
            }}
          >
            <span className="sel__opt-icon" aria-hidden="true">
              <Plus size={13} strokeWidth={1.8} />
            </span>
            <span className="sel__label">新建项目…</span>
          </button>
        )}
        onChange={(v) => onChange(v || null)}
      />
    </div>
  )
}

export function AgentWindow({ panel = 'none', onBranch }: AgentWindowProps) {
  const { projects } = useProjects()
  const sessionProjectId = useAgentStore((st) => st.sessionProjectId)
  const setSessionProject = useAgentStore((st) => st.setSessionProject)
  const items = useAgentStore((s) => s.items)
  const models = useAgentStore((s) => s.models)
  const model = useAgentStore((s) => s.model)
  const modelsLoading = useAgentStore((s) => s.modelsLoading)
  const thinkingLevel = useAgentStore((s) => s.thinkingLevel)
  const attachments = useAgentStore((s) => s.attachments)
  const refs = useAgentStore((s) => s.refs)
  const setRefs = useAgentStore((s) => s.setRefs)
  const streaming = useAgentStore((s) => s.streaming)
  /** 这一轮开始的墙上时间：运行中的 `Eidosing，用时 …` 靠它计时（照 DSH）。 */
  const liveRunStartedAt = useAgentStore((s) => s.liveRunStartedAt)
  /** 正在打开另一段会话：只画 `载入历史…`，隐藏输入卡（DSH 的 settling）。 */
  const sessionLoading = useAgentStore((s) => s.sessionLoading)
  /** 还没开始（没有一轮、也没在跑）—— 这是"会话发起"的姿态。 */
  const hero = items.length === 0 && !streaming && !sessionLoading
  const error = useAgentStore((s) => s.error)
  const sessionId = useAgentStore((s) => s.sessionId)
  const queued = useAgentStore((s) => s.queued)
  const mode = useAgentStore((s) => s.mode)
  const setMode = useAgentStore((s) => s.setMode)
  const regenerate = useAgentStore((s) => s.regenerate)
  const restoreAttachments = useAgentStore((s) => s.restoreAttachments)
  const setModel = useAgentStore((s) => s.setModel)
  const setThinkingLevel = useAgentStore((s) => s.setThinkingLevel)
  const addAttachments = useAgentStore((s) => s.addAttachments)
  const removeAttachment = useAgentStore((s) => s.removeAttachment)
  const setAttachments = useAgentStore((s) => s.setAttachments)
  const send = useAgentStore((s) => s.send)
  const stop = useAgentStore((s) => s.stop)
  const removeQueued = useAgentStore((s) => s.removeQueued)
  const editQueued = useAgentStore((s) => s.editQueued)
  const steerQueued = useAgentStore((s) => s.steerQueued)
  /** 正在大图预览的图片（输入框附件 / 已发送的消息图都能点开）。 */
  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null)

  /**
   * 对话正文的水平宽度（照 DSH，用户 2026-10-20）。
   * `contentWidth` 是渲染用的即时值；拖动时走 `liveWidth`，松手才写偏好。
   */
  const agentRef = useRef<HTMLElement>(null)
  /* 列宽（见 `useColumnWidth`：动画这一程正文宽跟着栏宽连续走，跨档才提交状态）；偏好得先声明。 */
  const [widthPreference, setWidthPreference] = useState<number | null>(() => readWidthPreference())
  const columnWidth = useColumnWidth(agentRef, widthPreference)
  /**
   * 输入卡座子的实测高度（px，0 = 还没量到）：轮次轨道要落在「顶栏下沿 → 输入卡上沿」
   * 这条带的**竖直中间**（照 DSH，用户 2026-10-20 给的图）。座子会随确认卡 / 待注入变高，
   * 所以量而不是写死。
   */
  const composerSeatRef = useRef<HTMLDivElement>(null)
  const [composerHeight, setComposerHeight] = useState(0)
  const [liveWidth, setLiveWidth] = useState<number | null>(null)
  const contentWidth = liveWidth ?? resolveContentWidth(columnWidth, widthPreference)
  const iconRow = contentWidth < COMPOSER_ICON_ROW_MAX_WIDTH
  /** 最后一条用户消息：它的时间/复制/编辑常驻；历史的 hover 才显示。 */
  const lastUserId = useMemo(() => {
    for (let i = items.length - 1; i >= 0; i -= 1) {
      if (items[i].role === 'user') return items[i].id
    }
    return null
  }, [items])
  /** 最后一轮从哪条用户消息开始（`-1` = 历史里没有用户消息）。 */
  const lastUserPosition = useMemo(() => {
    for (let i = items.length - 1; i >= 0; i -= 1) {
      if (items[i].role === 'user') return i
    }
    return -1
  }, [items])
  /**
   * 每一轮改过的画布组件（轮末「本轮改动」卡片）：按轮聚合 —— 一条用户消息开一轮，
   * 这一轮里所有 `apply_canvas_patch` 的成功结果都归到收尾那条 assistant（带
   * `turnUsage` 的那条）上。工具卡看逐次调用，这张卡给"这一轮总共动了哪些组件"。
   */
  const turnChangesById = useMemo(() => {
    const out = new Map<string, PatchChangeView[]>()
    let current: PatchChangeView[] = []
    for (const item of items) {
      if (item.role === 'user') {
        current = []
        continue
      }
      for (const tool of item.tools) {
        if (tool.status !== 'ok') continue
        const patch = asPatchView(tool.details)
        if (patch !== null && patch.changes.length > 0) current.push(...patch.changes)
      }
      if (item.turnUsage && current.length > 0) out.set(item.id, current.slice())
    }
    return out
  }, [items])
  /** 这一轮已经有内容了才画运行状态上方那条分割线（刚发出去时没有）。 */
  const currentTurnHasContent = items
    .slice(lastUserPosition + 1)
    .some(
      (item) =>
        item.role === 'assistant' &&
        (item.text.trim().length > 0 || item.tools.length > 0 || item.thinking.length > 0),
    )

  const scrollRef = useRef<HTMLDivElement>(null)
  /** 窄栏跳转的重试帧（有上限，见 JUMP_RETRY_FRAMES）。 */
  const jumpFrame = useRef<number | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  /**
   * 正文**按需加载**（照 DSH 的窗口分页，用户 2026-10-20）。
   *
   * 口径是**消息数**不是轮数（一轮可能几百条）：默认只挂最后一页（至少 50 条 /
   * 2 轮，最多 500 条）。往上补由用户**手动点「加载更早」** —— 照 DSH：
   * 滚到顶部不会自己拉历史（用户 2026-10-20："网上滚就自动加载了，不太好"）。
   *
   * 窗口起点是**粘住**的：新消息追加时不会把起点往前推，否则流式跑一会就把
   * 你正在读的那几轮甩掉了。
   */
  const stickRef = useRef(true)
  const [windowFrom, setWindowFrom] = useState<number | null>(null)
  const rawFrom = windowFrom === null ? tailPageStart(items) : windowFrom
  // 起点被截断（编辑重发/重新生成删掉了后面一大段）时不能切出空窗口 ——
  // 那时直接回到"从 0 开始"，至少不会让整段对话消失。
  const from = rawFrom >= items.length ? 0 : rawFrom
  const hasMore = from > 0
  const visibleItems = from === 0 ? items : items.slice(from)

  /** 当前档位（工作步骤展示）：分组、整轮折叠、运行明细、思考预览都读它。 */
  const policy = useStepDisplayPolicy()
  const revealedId = useRevealedMessage()
  const { flow, latestTurnId, lastItemId, isTurnCollapsed, setTurnCollapsed } = useTurnFlow({
    visibleItems,
    streaming,
    stepGrouping: policy.stepGrouping,
    foldCompletedTurns: policy.foldCompletedTurns,
    collapseTiming: policy.collapseTiming,
    sessionId,
  })

  /**
   * 跟随/回到底部：只有"本来就在底部"才继续跟；往上翻时不许被拽回去。
   * `following` 是渲染用的（回到底部按钮要不要出现），`followingRef` 给滚动回调同步读。
   */
  const [following, setFollowing] = useState(true)
  const followingRef = useRef(true)
  /**
   * 「读到哪儿了」—— 宽度一变（拖三栏的竖栏 / 拖正文把手）正文就重排，
   * 按锚点把正在读的那条消息拉回原来的屏幕位置；补历史也用它。
   */
  const reading = useReadingAnchor({ scrollRef, widthKey: contentWidth, followRef: followingRef })
  /** 平滑回底动画进行中：这期间不更新跟随态（否则按钮会闪一下又出现）。 */
  const returningRef = useRef(false)

  const setFollow = useCallback((next: boolean) => {
    if (followingRef.current === next) return
    followingRef.current = next
    stickRef.current = next
    setFollowing(next)
  }, [])

  // 换会话：回到"只挂尾部"，并丢掉上一个会话的锚点与跟随态。
  useEffect(() => {
    setWindowFrom(null)
    stickRef.current = true
    followingRef.current = true
    setFollowing(true)
    reading.clear()
  }, [sessionId, reading])

  // 第一次有消息时把"尾页起点"钉住，之后不再随追加漂移。
  useEffect(() => {
    if (windowFrom === null && items.length > 0) setWindowFrom(tailPageStart(items))
  }, [items, windowFrom])

  /** 手动补一页更早的历史（照 DSH：只有点按钮才补，往上滚不自动拉）。 */
  const loadEarlier = useCallback(() => {
    const next = previousPageStart(items, from)
    if (next >= from) return
    reading.captureForSettle()
    setWindowFrom(next)
  }, [items, from, reading])

  /** 轮次轨道点了一个还没挂载的老轮次：把窗口一页页扩到覆盖它（DSH 的 loadThrough）。 */
  const revealTurn = useCallback(
    (itemId: string) => {
      const index = items.findIndex((it) => it.id === itemId)
      if (index < 0) return
      reading.clear()
      setWindowFrom((current) => {
        const start = current === null ? tailPageStart(items) : Math.min(current, items.length)
        if (index >= start) return start
        return coverPageStart(items, start, index)
      })
    },
    [items, reading],
  )

  /**
   * 轨道收起（正文窄于断点）时，窄栏那枚「轮次」菜单要的梯子与跳转（用户 2026-11-11）。
   * 宽栏里右侧轨道自己在画，这里连梯子都不算（`NO_MARKS`）。
   */
  const railCollapsed = columnWidth > 0 && columnWidth <= TURN_RAIL_MIN_WIDTH
  /** 现在读到第几轮（轨道报上来；窄栏里它不画，但读数照跑）。 */
  const [activeTurn, setActiveTurn] = useState(-1)
  const navMarks = useMemo(
    () => (railCollapsed ? buildTurnMarks(items, streaming) : NO_MARKS),
    [railCollapsed, items, streaming],
  )
  /**
   * 跳到某一轮：先让它进正文（按需补页），随后**有限次**重试滚过去 ——
   * 补页要走一次 React 提交，一次 rAF 不一定够（与轨道那边同一个上限）。
   */
  const jumpToTurn = useCallback(
    (id: string) => {
      const container = scrollRef.current
      if (!container) return
      revealTurn(id)
      if (jumpFrame.current !== null) window.cancelAnimationFrame(jumpFrame.current)
      let tries = 0
      const attempt = () => {
        jumpFrame.current = null
        if (scrollTurnIntoView(container, id)) return
        tries += 1
        if (tries >= JUMP_RETRY_FRAMES) return
        jumpFrame.current = window.requestAnimationFrame(attempt)
      }
      attempt()
    },
    [revealTurn],
  )

  // 发布给外壳（顶栏 action 区 / 四栏栏头那枚按钮）；离开对话就复位。
  useEffect(() => {
    publishTurnNav({
      marks: navMarks,
      collapsed: railCollapsed,
      active: activeTurn,
      loadedFrom: from,
      jump: jumpToTurn,
    })
    return () => resetTurnNav()
  }, [navMarks, railCollapsed, activeTurn, from, jumpToTurn])

  useEffect(
    () => () => {
      if (jumpFrame.current !== null) window.cancelAnimationFrame(jumpFrame.current)
    },
    [],
  )

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    setFollow(true)
    const smooth = typeof el.scrollTo === 'function' && !prefersReducedMotion()
    returningRef.current = smooth
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
    } else {
      el.scrollTop = el.scrollHeight
    }
  }, [setFollow])

  const onBodyScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    if (returningRef.current) {
      if (distance > 2) return
      returningRef.current = false
    }
    // 滞回：离底 <80 才算跟随，>120 才取消 —— 免得在阈值上来回抖。
    setFollow(distance < 80 ? true : distance > 120 ? false : followingRef.current)
    // 注意：**不在这里补历史**。照 DSH，往上滚只是"看见了加载更早的入口"，
    // 要不要补由用户点那枚按钮（用户 2026-10-20："滚就自动加载，不太好"）。
  }

  // 生成中也能发 —— 那时它是"插话"（见 submit 与 store.send）。
  const {
    input,
    setInput,
    canSend,
    editIndex,
    setEditIndex,
    editFromHistory,
    onSubmit,
    onKeyDown,
    onFiles,
    onPaste,
  } = useAgentComposer({
    sessionId,
    attachments,
    setAttachments,
    refs,
    setRefs,
    send,
    streaming,
    queued,
    steerQueued,
    addAttachments,
    restoreAttachments,
    inputRef,
  })
  useEffect(() => {
    const el = scrollRef.current
    if (el && stickRef.current) el.scrollTop = el.scrollHeight
  }, [items])

  /**
   * 量对话区的列宽（`.agent` 的 clientWidth，DSH 的 64% 拿它算），窗口/侧栏变了要重量（RO；
   * jsdom 没有就量一次）。画之前量：首帧即真实列宽，与路由骨架一致，切过去不跳。
   */
  /**
   * 量输入卡座子的高度（轮次轨道 / 回到底部按钮的位置都要用）。
   *
   * 依赖里必须带 `panel`：轨迹面板那条分支**不渲染**座子，首次 effect 拿不到 ref
   * 会直接 return；如果依赖是 `[]`，切回对话后永远不会再量一次，座高一直是 0 ——
   * 表现就是"回到底部"掉到窗口最底下、压在统计条上（用户 2026-10-20 的截图）。
   */
  useEffect(() => {
    const el = composerSeatRef.current
    if (!el) return
    const measure = () => setComposerHeight(el.getBoundingClientRect().height)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [panel])

  /**
   * 输入框按内容**长高**，到 `INPUT_MAX_HEIGHT`（DSH 的 336px）才滚。
   *
   * textarea 固定 `rows={1}` 时浏览器不会自己长高，只在框里滚 —— 用户要的是
   * "增加输入框的高度，不要滑动"（2026-10-20）。每次 `input` 变化先归零再量
   * `scrollHeight`，才能既长高也能在删字后缩回去。
   */
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, INPUT_MAX_HEIGHT)}px`
    el.style.overflowY = el.scrollHeight > INPUT_MAX_HEIGHT ? 'auto' : 'hidden'
  }, [input])

  // 大图预览：Esc 关掉（点背景 / 关闭键也能关）。
  useEffect(() => {
    if (!preview) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setPreview(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [preview])

  /**
   * 空对话时把焦点放到输入框。
   *
   * 发起面如果还要用户先点一下输入框，那它就不算"准备好"了 —— 这是"会话发起"该有的
   * 默认姿态（用户 2026-10-19：先打磨会话发起）。
   */
  useEffect(() => {
    if (streaming) return
    if (sessionLoading) return
    if (items.length > 0) return
    inputRef.current?.focus()
  }, [streaming, sessionLoading, items.length])

  /* 传给 `Message` 的回调必须**引用稳定**，否则 memo 失效 —— 每敲一个字都会把整段
     对话（几百条消息）全部重渲染 + 重新解析 markdown，表现就是"打字特别卡"。 */
  const regenerateLast = useCallback(() => {
    void regenerate()
  }, [regenerate])

  const openPreview = useCallback((src: string, alt: string) => {
    setPreview({ src, alt })
  }, [])

  return (
    <section
      ref={agentRef}
      className="agent"
      data-product={agentProduct.dataProduct}
      aria-label="AI 助手"
      aria-busy={sessionLoading || undefined}
      data-phase={hero ? 'hero' : 'active'}
      data-session-loading={sessionLoading ? 'true' : undefined}
      style={
        {
          '--agent-content-width': `${contentWidth}px`,
          ...(composerHeight > 0 ? { '--agent-composer-height': `${composerHeight}px` } : {}),
        } as CSSProperties
      }
    >
      {panel === 'trajectory' && !sessionLoading ? (
        <TrajectoryPanel items={items} onOpenImage={openPreview} />
      ) : (
        <>
          <div className="agent__body" ref={scrollRef} onScroll={onBodyScroll}>
            {hero && <div className="agent__hero-spacer" />}
            <div className="agent__column">
              {/* 读历史：内容形状的骨架（不是一行贴在顶上的文字）。
                  中心落在视口上 1/3 —— 用户 2026-10-30："位置又特别靠上"。 */}
              {sessionLoading && <ConversationSkeleton />}
              {/* 会话发起：还没有任何一轮时，给一个居中的落点。
            只写"这是什么地方"和"怎么发出去"，不铺能力清单、不做建议卡片。 */}
              {!sessionLoading && items.length === 0 && !streaming && <AgentHero />}
              {!sessionLoading && hasMore && (
                <button type="button" className="agent__load-earlier" onClick={loadEarlier}>
                  加载更早
                </button>
              )}
              {!sessionLoading &&
                flow.map((turn) => {
                  const collapsed = isTurnCollapsed(turn)
                  const isLatestTurn = turn.id === latestTurnId
                  return (
                    <div className="agent__turn" key={turn.id} data-turn-id={turn.id}>
                      {turn.entries.map((entry) => {
                        if (entry.kind === 'user') {
                          return (
                            <UserMessage
                              key={entry.key}
                              item={entry.item}
                              canEdit={!streaming && entry.item.index >= 0}
                              isLatestUser={entry.item.id === lastUserId}
                              revealed={entry.item.id === revealedId}
                              onEditFromHistory={editFromHistory}
                              onPreviewImage={openPreview}
                            />
                          )
                        }
                        if (entry.kind === 'header') {
                          return (
                            <TurnHeaderRow
                              key={entry.key}
                              info={entry.info}
                              collapsed={collapsed}
                              onToggle={() => setTurnCollapsed(turn.id, !collapsed)}
                            />
                          )
                        }
                        if (entry.kind === 'answer') {
                          return <AnswerBubble key={entry.key} tool={entry.tool} />
                        }
                        if (entry.kind === 'group') {
                          // 整轮收起时过程行整段不画 —— 最终回答、错误、动作行照留。
                          return collapsed ? null : (
                            <ProcessGroup key={entry.key} group={entry.group} policy={policy} />
                          )
                        }
                        return (
                          <AssistantMessage
                            key={entry.key}
                            item={entry.item}
                            text={entry.text}
                            tail={entry.tail}
                            footer={entry.footer}
                            error={entry.error}
                            stopped={entry.stopped}
                            // 只有最后一条、且已经落进 transcript 的回答能重跑。
                            canRegenerate={
                              entry.item.id === lastItemId &&
                              entry.item.index >= 0 &&
                              !entry.item.streaming &&
                              !streaming
                            }
                            isLatestTurn={isLatestTurn}
                            revealed={entry.item.id === revealedId}
                            isTurnRunning={isLatestTurn && streaming}
                            turnChanges={turnChangesById.get(entry.item.id)}
                            onRegenerate={regenerateLast}
                            onBranch={onBranch}
                          />
                        )
                      })}
                    </div>
                  )
                })}
              {!sessionLoading && streaming && (
                <RunningStatus startedAt={liveRunStartedAt} showDivider={currentTurnHasContent} />
              )}
              {!sessionLoading && error && <ErrorRow raw={error} />}
            </div>
            <div
              className="agent__composer-seat"
              ref={composerSeatRef}
              data-loading={sessionLoading ? 'true' : undefined}
            >
              {/* 输入卡上方的浮窗：提问 / 任务 / 确认（见 ComposerDock 的注释）。 */}
              <ComposerDock />

              {/* 「先出方案」模式下，方案出来之后给一个明确的下一步 ——
          否则用户只能自己再打一句"开始吧"，而那时模式还是只读。 */}

              {/* 排队消息（照 DSH 的 QueueDock）：生成中发出的消息在这里排着，
                  本轮结束后作为下一轮开始 —— 还没被模型看到就不画进对话流。
                  每行是**编辑 / 删除 / 插话**，与 DSH 一致（编辑在行内改，不撤回输入框）。 */}
              <QueueDock
                items={queued}
                running={streaming}
                onEdit={editQueued}
                onRemove={removeQueued}
                onSteer={steerQueued}
              />

              {/* 输入卡：按 DSH 的骨架分三段 ——
          上沿"这段对话在哪个上下文 + 模式"，中间输入，下沿"工具 + 模型 + 思考强度 + 发出去"。
          会话切换已移到侧栏「对话」组，浮窗不再自带会话下拉。 */}
              {/* 已经在项目里的会话**不再显示这行**：归属在创建时就定了（迁移 046），
            摆一个禁用/不可改的项目名只是噪音（用户 2026-10-19："在项目里的会话，
            这个对话框上面就不要再放项目的选择了"）。新会话仍要能选。 */}
              <SessionProjectPicker
                sessionId={sessionId}
                sessionProjectId={sessionProjectId}
                projects={projects}
                onChange={setSessionProject}
              />

              <form className="agent__composer" onSubmit={onSubmit}>
                {attachments.length > 0 && (
                  <div className="agent__attach-list">
                    {attachments.map((a) => (
                      <div key={a.id} className="agent__attach-item">
                        <button
                          type="button"
                          className="agent__attach-open"
                          aria-label={`预览 ${a.name}`}
                          onClick={() => setPreview({ src: a.previewUrl, alt: a.name })}
                        >
                          <img className="agent__attach-img" src={a.previewUrl} alt={a.name} />
                        </button>
                        <button
                          type="button"
                          className="agent__attach-remove"
                          aria-label={`移除 ${a.name}`}
                          onClick={() => removeAttachment(a.id)}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <ComposerInput
                  input={input}
                  setInput={setInput}
                  inputRef={inputRef}
                  editIndex={editIndex}
                  setEditIndex={setEditIndex}
                  attachmentsCount={attachments.length}
                  queuedCount={queued.length}
                  onKeyDown={onKeyDown}
                  onPaste={onPaste}
                />

                <div className="agent__composer-row">
                  {/* `+` 是"往这一轮里加东西"的总入口：文件 / 目标 / 计划 / 反馈。
              没实现的置灰标「待接入」，等能力补齐再打开。 */}
                  <ComposerAttach onPickFile={() => fileRef.current?.click()} />
                  {/* 自主档位紧跟加号（用户 2026-10-19："移动到加号右侧"）——
              它是"这一轮怎么跑"的设置，跟"往里加东西"同一组。 */}
                  <ChoiceMenu
                    label="自主档位"
                    value={mode}
                    options={AGENT_MODES.map((m) => ({
                      value: m,
                      label: MODE_LABEL[m],
                      icon: <ModeIcon mode={m} />,
                    }))}
                    icon={<ModeIcon mode={mode} />}
                    menuClassName="agent__picker-menu--compact"
                    onChange={setMode}
                    compact={iconRow}
                  />
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    multiple
                    hidden
                    onChange={onFiles}
                  />
                  <span className="agent__composer-spacer" />
                  {/* 模型 + 推理等级是一件事（这一轮用哪个脑子、想多深），所以一个触发器；
              打开是根菜单两行，点哪行整个浮层换成那一项的列表（照 DSH 的两段式）。
              原来是两个并排的原生 select —— 浏览器默认长相，还各占一块（用户 2026-10-19）。 */}
                  <ModelPicker
                    models={models}
                    model={model}
                    level={thinkingLevel}
                    loading={modelsLoading}
                    onModel={setModel}
                    onLevel={setThinkingLevel}
                    compact={iconRow}
                  />
                  {/* 右下角只有**一枚**主按钮（用户 2026-10-20："同一个按钮，改里面的 icon"）：
                      空闲=发送（↑）；生成中且输入框空着=停止（■，DSH 的 rx=3 圆角方块）；
                      生成中但**输入了字**=发送（↑），发出去的消息进队列（见 store.send 的 followUp）。 */}
                  {streaming && input.trim().length === 0 ? (
                    <button
                      type="button"
                      className="agent__send agent__send--stop"
                      aria-label="停止"
                      data-tooltip="停止"
                      onClick={stop}
                    >
                      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                        <rect x="3" y="3" width="10" height="10" rx="3" fill="currentColor" />
                      </svg>
                    </button>
                  ) : (
                    <button
                      type="submit"
                      className="agent__send"
                      aria-label="发送"
                      disabled={!canSend}
                    >
                      {/* 与 DSH 同一枚图标：**实心**箭头（16×16，路径几乎占满 box），
                          不是 lucide 的细线箭头 —— 后者在 34 的圆里又小、又头重脚轻，
                          看着像没居中（用户 2026-10-20）。 */}
                      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                        <path
                          d="M8.3125 0.980183C8.66767 1.0531 8.97902 1.20418 9.2627 1.43233C9.48724 1.61297 9.73029 1.85793 9.97949 2.10714L14.707 6.83468L13.293 8.24874L9 3.95577V15.0417H7V3.95577L2.70703 8.24874L1.29297 6.83468L6.02051 2.10714C6.26971 1.85793 6.51277 1.61297 6.7373 1.43233C6.97662 1.23986 7.28445 1.04402 7.6875 0.980183C7.8973 0.947006 8.1031 0.95516 8.3125 0.980183Z"
                          fill="currentColor"
                        />
                      </svg>
                    </button>
                  )}
                </div>
              </form>

              {!hero && <ConversationStats columnWidth={columnWidth} />}

              {/* 没有可用模型时给一个直接入口 —— 端点的排障面已经收掉（用户 2026-10-19：
          "端点先不要了"），这里去设置首页的「模型」配端点，别让"没模型"变成死局。 */}
              {hero && !modelsLoading && models.length === 0 && (
                <p className="agent__hint">
                  没有可用模型
                  <button
                    type="button"
                    className="agent__link"
                    onClick={() => appNavigate(ROUTES.settingsStats)}
                  >
                    配置 AI
                  </button>
                </p>
              )}

              {/* hero 相位的另一半留白：与上面那个成对，把「标题 + 输入卡」压到竖直中间。 */}
            </div>
            {hero && <div className="agent__hero-spacer" />}
          </div>

          {/* 右侧轮次轨道（照 DSH）：每轮一枚刻度，hover 出预览，点一下跳过去。
          它挂在滚动容器**外面** —— 正文滚，轨道不滚。
          还没挂进正文的轮次刻度会短一截（DSH 的 `markUnloaded`），点它会先补页再跳。 */}
          {!sessionLoading && (
            <TurnRail
              items={items}
              loadedFrom={from}
              scrollRef={scrollRef}
              streaming={streaming}
              containerWidth={columnWidth}
              sessionKey={sessionId ?? 'new'}
              onBeforeJump={revealTurn}
              onActiveChange={setActiveTurn}
            />
          )}

          {/* 回到底部（照 DSH）：只有不在跟随时才出现。 */}
          {!sessionLoading && !following && (
            <button
              type="button"
              className="agent__to-bottom"
              aria-label="回到底部"
              data-tooltip="回到底部"
              onClick={scrollToBottom}
            >
              <ChevronDown size={16} strokeWidth={1.8} aria-hidden="true" />
            </button>
          )}
        </>
      )}

      {/* 正文两侧的宽度把手（照 DSH：hero 和轨迹视图里都不出现）。 */}
      {!hero && !sessionLoading && panel !== 'trajectory' && (
        <>
          <ConversationWidthHandle
            side="left"
            onStart={() => contentWidth}
            onDrag={(width) => setLiveWidth(resolveContentWidth(columnWidth, width))}
            onCommit={(width) => {
              const next = resolveContentWidth(columnWidth, width)
              setWidthPreference(next)
              writeWidthPreference(next)
              setLiveWidth(null)
            }}
            onEnd={() => setLiveWidth(null)}
            onWheel={(event) => {
              scrollRef.current?.scrollBy({ top: event.deltaY })
            }}
          />
          <ConversationWidthHandle
            side="right"
            onStart={() => contentWidth}
            onDrag={(width) => setLiveWidth(resolveContentWidth(columnWidth, width))}
            onCommit={(width) => {
              const next = resolveContentWidth(columnWidth, width)
              setWidthPreference(next)
              writeWidthPreference(next)
              setLiveWidth(null)
            }}
            onEnd={() => setLiveWidth(null)}
            onWheel={(event) => {
              scrollRef.current?.scrollBy({ top: event.deltaY })
            }}
          />
        </>
      )}

      {/* 大图预览：点输入框的附件或已发送的图片都能打开；点背景 / ✕ / Esc 关掉。 */}
      {preview && (
        <div
          className="image-preview"
          role="dialog"
          aria-modal="true"
          aria-label="图片预览"
          onClick={() => setPreview(null)}
        >
          <img
            className="image-preview__img"
            src={preview.src}
            alt={preview.alt}
            onClick={(e) => e.stopPropagation()}
          />
          <button
            type="button"
            className="image-preview__close"
            aria-label="关闭预览"
            onClick={() => setPreview(null)}
          >
            ✕
          </button>
        </div>
      )}
    </section>
  )
}
