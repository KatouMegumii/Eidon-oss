/**
 * AI 助手的**应用级入口**（P7）。
 *
 * 历史：这里曾经是"浮动球 + 浮窗"。用户 2026-10-19 定："会话我不希望是弹窗了，
 * 就直接在主视区显示" —— 于是对话变成 `/chat` 这个**路由页**，浮球与浮窗都退场。
 *
 * 现在它只剩两件事：
 * ① ⌘I 跳到对话页（键位走设置里那份注册表，**不写死**，改了键当场生效）；
 * ② 模型列表与"重开还在"的初始化（页面可能直接从别的路由进来，所以放在这层）。
 *
 * 之所以还留一层而不塞进 `ConversationPage`：⌘I 要在**任何页面**都能用。
 */
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { COMMANDS, registerCommand } from '../../lib/commands'
import { ROUTES, newSessionIntent } from '../../lib/routeUtils'
import { useEditorSettings, resolveShortcut, comboMatches } from '../../lib/editor/editorSettings'
import { isMac } from '../../lib/platform'

/**
 * 对话运行时（`store/agentStore` → `lib/ai/agent` → pi-agent / Anthropic SDK / typebox，压缩后约 300 KB）
 * 只在这里**动态** import：这个组件在首屏，静态 import 会把整套运行时拖进入口包（2026-11-04 实测
 * 首屏 JS 779 KB 里大半是它）。对话页本身静态 import store，进 `/chat` 时随页面一起到。
 */
const agentStore = () => import('../../store/agentStore').then((m) => m.useAgentStore.getState())

export function AgentEntry() {
  const navigate = useNavigate()

  useEffect(() => {
    void agentStore().then((store) => {
      void store.loadModels()
      // 拉会话列表 + 恢复最近一次会话（"跑一半重开还在"）。只做一次。
      void store.init()
    })
  }, [])

  useEffect(() => {
    // 外壳不 import agentStore：侧栏的「新会话」走 command bus，由这里接。
    registerCommand({
      id: COMMANDS.newSession,
      label: '新会话',
      run: () => void agentStore().then((store) => store.newSession()),
    })
    // 侧栏改了某段对话（改名 / 归档 / 置顶 / 分叉）：把列表与"当前这段"的标题对一遍。
    registerCommand({
      id: COMMANDS.sessionsChanged,
      label: '刷新会话',
      run: () => void agentStore().then((store) => store.loadSessions()),
    })
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const bindings = useEditorSettings.getState().keybindings
      if (!comboMatches(resolveShortcut('app', 'toggle-agent', bindings, isMac), e)) return
      e.preventDefault()
      // 已经在对话页就开一段新的（原来的语义是"开关浮窗"，现在是"去对话"）。
      navigate(ROUTES.chat(), { state: newSessionIntent() })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate])

  return null
}
