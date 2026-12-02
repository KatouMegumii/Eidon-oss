/**
 * 对话页（P7 · 用户 2026-10-19：会话不要弹窗，直接在主视区）。
 *
 * 它只是"路由 ↔ store"的适配层：地址里的会话 id 决定读哪一段对话，
 * 界面本身仍然是 `AgentWindow`（`surface="page"`）—— 对话逻辑一行都没有重写。
 *
 * 为什么放在 `<AppShell>` 里而不是像原来那样挂在路由外：
 * 这样它才和别的页面一样有侧栏、顶栏、面包屑（一个视口里只有一条外壳与一个 logo），
 * 也才谈得上"会话是一个页面"。
 */
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { AgentWindow } from './AgentWindow'
import { ConversationTopbar } from './ConversationTopbar'
import { useAgentStore } from '../../store/agentStore'
import { ROUTES } from '../../lib/routeUtils'
/** 对话页样式：路由级加载（Release 1.2）；不再从 styles/index.css 全站引入。 */
import './ai-chat.css'

/**
 * 「新会话」入口的统一实现（用户 2026-11-06）：
 *
 * - 总按钮：清空即可 —— `clear()` 会**继承上一段**的项目 / 模型 / 思考档；
 * - 项目行的 +：清空后绑这个项目，模型取**该项目上一段会话**用过的，
 *   该项目还没有会话时才退回当前默认。
 */
async function applyFreshIntent(projectId: string | null): Promise<void> {
  const store = useAgentStore.getState()
  store.newSession()
  if (!projectId) return
  store.setSessionProject(projectId)

  const list = await store.loadSessions()
  const last = list.find((s) => s.project_id === projectId && s.model)
  if (!last?.model) return
  // 期间用户可能已经开口 / 换了项目 —— 那就别再把默认值盖上去。
  const now = useAgentStore.getState()
  if (now.sessionId !== null || now.sessionProjectId !== projectId) return
  now.setModel(last.model)
}

export default function ConversationPage({
  embedded = false,
  panel: panelProp,
  onTogglePanel,
}: {
  embedded?: boolean
  /**
   * 主视区看哪一屏（`none` = 对话、`trajectory` = 轨迹）。
   *
   * 不传就自己管（整屏对话页）；四栏那一屏由 `app/ChatCanvasSplit` 传进来 ——
   * 那一屏的「轨迹」开关画在对话栏头（`TrajectoryToggleButton`），状态得跟着栏头走。
   */
  panel?: 'none' | 'trajectory'
  /** 受控时的开关（不传 = 页面自己切）。 */
  onTogglePanel?: () => void
}) {
  const { sessionId } = useParams<{ sessionId: string }>()
  const init = useAgentStore((s) => s.init)
  const loadModels = useAgentStore((s) => s.loadModels)
  const switchSession = useAgentStore((s) => s.switchSession)
  const current = useAgentStore((s) => s.sessionId)
  const title = useAgentStore((s) => s.sessionTitle)
  /* 只读条数：订阅整个 `items` 会让每一帧流式（整份 transcript 重建）都把这一层连带重渲染。 */
  const itemCount = useAgentStore((s) => s.items.length)
  const sessionLoading = useAgentStore((s) => s.sessionLoading)
  const streaming = useAgentStore((s) => s.streaming)
  const navigate = useNavigate()
  /**
   * 「空会话只补加载一次」的记号（见下面那条 effect）。
   * 用 ref 而不是 state：它只用来防重，不该触发渲染。
   */
  const rehydrated = useRef<string | null>(null)

  /**
   * 入口意图（用户 2026-11-06）：点侧栏「新会话」/ 项目行的「新对话」时，
   * 调用方带 `navigation state.fresh = true`（可带 `projectId`）——
   * 那就是"明确要开一段新的"，**不许**再把上一次的会话恢复回来。
   */
  const location = useLocation()
  const intent = (location.state ?? null) as {
    fresh?: boolean
    projectId?: string
    nonce?: number
  } | null
  /** 意图序号：每次点「新会话」都会变，所以**同一路由再点一次**也会重新执行。 */
  const freshNonce = intent?.fresh ? (intent.nonce ?? 0) : 0
  const freshProjectId = intent?.projectId ?? null

  // 只有"从别的入口进来"才恢复上一次的会话；新会话入口一进来就不该恢复。
  const bootRan = useRef(false)
  useEffect(() => {
    void loadModels()
    if (bootRan.current) return
    bootRan.current = true
    if (!freshNonce) void init()
  }, [loadModels, init, freshNonce])

  // 每次「新会话」都按最新意图重来：清空 → 绑项目 → 取该项目上一段会话的模型。
  useEffect(() => {
    if (!freshNonce) return
    void applyFreshIntent(freshProjectId)
  }, [freshNonce, freshProjectId])

  /**
   * 挂载那一刻 store 里的会话。地址没有 id 时，**只有"新出现的"会话才值得写回地址**
   * （发出第一句之后 id 才有）。挂载时就存在的那段是"上一次的会话"，
   * 拿它往地址里写 = 点新会话却跳回旧会话（2026-11-06 用户报的 bug）。
   */
  const seenSession = useRef<string | null>(current)

  /**
   * store → 地址：**发出第一句之后会话就有了 id，地址必须跟上**。
   *
   * 不同步会出现这一串（2026-10-19 实机崩过）：发出第一句 → store 有 sessionId、
   * 地址还是 `/chat` → 下面那个"地址 → 会话"的 effect 判定"地址说新对话、store 却有会话"
   * → 调 `newSession()` → `clear()` → `agent.reset()`，而此时正在流式输出
   * → pi 抛 `Agent is already processing` → 整页崩。
   * 用 `replace` 而不是 push：这是同一段对话，不该在历史里留一格。
   */
  useEffect(() => {
    if (!current || sessionId) return
    if (current === seenSession.current) return
    navigate(ROUTES.chat(current), { replace: true })
  }, [current, sessionId, navigate])

  /**
   * 地址 → 当前会话：只有在地址**明确指着另一段**时才切换。
   *
   * 关键口径（2026-10-19 崩过之后定的）：**地址没有 id ≠ 要清空**。
   * 清空是侧栏那枚「新会话」的意图（它先 `newSession()` 再导航过来），
   * 页面自己绝不清空 —— 否则"刚发出第一句、id 还没进地址"这个中间态会被误判成
   * "用户要新对话"，于是 `clear()` → `agent.reset()` → pi 在流式输出时抛
   * `Agent is already processing` → 整页红屏。
   */
  useEffect(() => {
    if (!sessionId) return
    if (sessionId !== current) {
      void switchSession(sessionId)
      return
    }
    /**
     * 地址里的 id 与 store 里的当前会话**相同**、但一条消息都没有 —— 这时候上面的
     * `sessionId !== current` 不成立，**什么都不会加载**，界面就停在空会话上。
     * 典型入口就是"从设置返回"：store 里还留着这个 id，items 却已经被清过。
     *
     * 只补一次（`rehydrated` 按 id 记）：空会话本来就可能是合法的（刚建、还没说话），
     * 无脑重试会变成死循环。加载中 / 正在流式时也不碰。
     */
    if (itemCount > 0 || sessionLoading || streaming) return
    if (rehydrated.current === sessionId) return
    rehydrated.current = sessionId
    void switchSession(sessionId)
  }, [sessionId, current, itemCount, sessionLoading, streaming, switchSession])

  /** 主视区看"对话"还是"轨迹"（顶栏那枚图标切换）。切会话时回到对话。 */
  const [ownPanel, setOwnPanel] = useState<'none' | 'trajectory'>('none')
  useEffect(() => {
    setOwnPanel('none')
  }, [sessionId])
  const panel = panelProp ?? ownPanel
  const togglePanel =
    onTogglePanel ?? (() => setOwnPanel((p) => (p === 'none' ? 'trajectory' : 'none')))

  /**
   * 从某一轮分叉：store 在库里复制出新的那一段（**不改当前会话**），
   * 然后只把地址换过去 —— 地址 → store 那条 effect 会完成切换。
   * 不在这里直接 `switchSession`：地址还停在旧 id，两条 effect 会互相拽回去。
   */
  const branchFrom = async (itemIndex: number) => {
    const id = await useAgentStore.getState().branchAt(itemIndex)
    if (id) navigate(ROUTES.chat(id), { replace: true })
  }

  return (
    <>
      {/* 三栏里顶栏归页面编辑器 —— 这里一处都不注入（见 `ConversationTopbar`）。 */}
      {!embedded && (
        <ConversationTopbar
          panel={panel}
          title={title}
          sessionId={sessionId}
          onTogglePanel={togglePanel}
        />
      )}
      <AgentWindow panel={panel} onBranch={(index) => void branchFrom(index)} />
    </>
  )
}
