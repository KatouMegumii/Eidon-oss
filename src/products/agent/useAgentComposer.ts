/**
 * 输入卡的"文字与动作"：草稿、发送、回车/粘贴/选文件、撤回历史消息。
 *
 * 从 `AgentWindow.tsx` 抽出来（2026-10-22，当时模块收口的
 * `useAgentComposer`）。抽的是**状态与事件**，不涉及滚动/跟随/量宽 ——
 * 那些还留在外壳里（它们跟消息列表、视口尺寸绑在一起）。
 *
 * 行为保持不变的三处细节（都是踩过的）：
 * 1. **草稿按会话存**（内存 Map，不落库）：切会话存旧的、恢复新的；编辑目标也一起存。
 * 2. **输入框不接受换行**：Enter 发送、Shift+Enter 也不换行，粘贴的换行折成空格。
 * 3. **IME 组合中的 Enter 不算发送**（`isComposing` / `keyCode === 229`）。
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react'
import type { AgentAttachment } from '../../store/agentStore'
import type { AgentRef } from '../../lib/ai/refs'
import type { ChatItem } from '../../lib/ai/transcript'

export interface ComposerDraft {
  input: string
  attachments: AgentAttachment[]
  /** 待发的 `@` 引用（跟着草稿一起按会话存）。 */
  refs: AgentRef[]
  editIndex: number | null
}

export function useAgentComposer({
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
}: {
  sessionId: string | null
  attachments: AgentAttachment[]
  setAttachments: (next: AgentAttachment[]) => void
  /** 待发的 `@` 引用（挑中的数据集 / 页面）。 */
  refs: AgentRef[]
  setRefs: (next: AgentRef[]) => void
  send: (text: string, opts?: { replaceFrom?: number }) => void | Promise<void>
  streaming: boolean
  queued: unknown[]
  steerQueued: () => void
  addAttachments: (files: File[]) => void | Promise<void>
  /** 把一条历史消息里的图片放回输入卡（形状就是 `ChatItem.images`）。 */
  restoreAttachments: (images: readonly { data: string; mimeType: string }[]) => void
  inputRef: RefObject<HTMLTextAreaElement | null>
}) {
  const [input, setInput] = useState('')
  /** 正在编辑的历史消息（只标记；发送时才替换，点编辑时历史不消失）。 */
  const [editIndex, setEditIndex] = useState<number | null>(null)
  /** 能不能发：有文字或有附件（表单按钮与 Enter 共用这一个判据）。 */
  const canSend = input.trim().length > 0 || attachments.length > 0

  /**
   * 每个会话各自的未发送草稿（文字 / 附件 / 编辑目标）。
   *
   * **只在内存里**：切换会话时保存并恢复，重启应用即清空。草稿是 UI 状态、不是对话
   * 历史，所以不落库；编辑目标又绑着消息下标，跨重启恢复反而容易指错（见 2026-10-20 的讨论）。
   */
  const draftsRef = useRef(new Map<string, ComposerDraft>())
  const draftRef = useRef<ComposerDraft>({ input, attachments, refs, editIndex })
  draftRef.current = { input, attachments, refs, editIndex }
  const lastSessionRef = useRef<string | null>(sessionId)

  // 换会话：把当前草稿存回旧会话，再恢复新会话的草稿（没有就清空），
  // 避免 A 会话的文字/附件/编辑目标串到 B 会话。
  useEffect(() => {
    const prev = lastSessionRef.current
    if (prev === sessionId) return
    if (prev) draftsRef.current.set(prev, draftRef.current)
    const next = sessionId ? draftsRef.current.get(sessionId) : undefined
    setInput(next?.input ?? '')
    setEditIndex(next?.editIndex ?? null)
    setAttachments(next?.attachments ?? [])
    setRefs(next?.refs ?? [])
    lastSessionRef.current = sessionId
  }, [sessionId, setAttachments, setRefs])

  const submit = useCallback(() => {
    if (!canSend) return
    const text = input
    const replaceFrom = editIndex
    setInput('')
    setEditIndex(null)
    if (replaceFrom !== null) void send(text, { replaceFrom })
    else void send(text)
  }, [canSend, editIndex, input, send])

  /**
   * 编辑一条历史消息 = **撤回输入框**（用户 2026-10-20）：
   * 截断到它之前、把文字与图片放回输入卡，接着在输入框里改完再发。
   * 这样不会在对话里留一条重复的旧消息。
   */
  const editFromHistory = useCallback(
    (item: ChatItem) => {
      if (streaming) return
      setEditIndex(item.index)
      setInput(item.text)
      restoreAttachments(item.images ?? [])
      // 引用也是这条消息的一部分：编辑重发时把当时 @ 的那几个放回输入卡，
      // 否则"再发一次"会悄悄丢掉 id。
      setRefs(item.refs ?? [])
      window.setTimeout(() => inputRef.current?.focus(), 0)
    },
    [streaming, restoreAttachments, setRefs, inputRef],
  )

  /** 放弃编辑：退出编辑态并清掉撤回的草稿，避免它被当成一条新消息发出去。 */
  const cancelEdit = useCallback(() => {
    setEditIndex(null)
    setInput('')
    setAttachments([])
    setRefs([])
  }, [setAttachments, setRefs])

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    submit()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Cmd/Ctrl+Enter：把排队的消息全部改成插话（DSH 同款手势）。
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      if (queued.length > 0) steerQueued()
      return
    }
    // **不接受任何换行**（用户 2026-10-20："输入框不能有回车，就跟 dsh 一样"）：
    // Enter 发送；Shift+Enter 也不插换行（DSH 里 Shift+Enter 会换行，但这里按用户
    // 的要求一律不换行），粘贴进来的换行在 onPaste 里折成空格。
    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault()
      return
    }
    if (e.key !== 'Enter') return
    // IME composition: Enter confirms the candidate, it must not send.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    e.preventDefault()
    submit()
  }

  const onFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    if (files.length > 0) void addAttachments(files)
    e.target.value = ''
  }

  /**
   * 直接往输入框里粘贴截图（用户 2026-10-19："能够直接在输入框里粘贴"）。
   *
   * 只看 `clipboardData.items` 里的图片；**有图就接管这次粘贴** ——
   * 截图工具常常同时带一段 text/html，不拦的话会有一串无意义文字落进输入框。
   * 粘进来的图走跟「+」完全相同的 `addAttachments`，所以预览/发送是同一条路。
   */
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData.items)
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null)
    if (files.length > 0) {
      e.preventDefault()
      void addAttachments(files)
      return
    }
    // 纯文本粘贴：**把换行折成空格**（用户 2026-10-20："复制的内容，可以把回车
    // 粘贴进去，这是不应该的；输入框不能有回车"）。没有换行就放给浏览器默认处理
    // （保留 caret / undo）；有换行才接管，并把 caret 放回插入点之后。
    const text = e.clipboardData.getData?.('text/plain') ?? ''
    if (text === '' || !/[\r\n]/.test(text)) return
    e.preventDefault()
    const flat = text.replace(/\r?\n+/g, ' ')
    const el = e.currentTarget
    const start = el.selectionStart
    const end = el.selectionEnd
    setInput(`${input.slice(0, start)}${flat}${input.slice(end)}`)
    requestAnimationFrame(() => {
      el.selectionStart = start + flat.length
      el.selectionEnd = start + flat.length
    })
  }

  return {
    input,
    canSend,
    setInput,
    editIndex,
    setEditIndex,
    submit,
    editFromHistory,
    cancelEdit,
    onSubmit,
    onKeyDown,
    onFiles,
    onPaste,
  }
}
