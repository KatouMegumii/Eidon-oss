/**
 * 输入框本体 + 上面那两行（`@` 引用胶囊、提及候选）。
 *
 * 从 `AgentWindow` 拆出来（2026-11-13）：外壳那个函数已经贴着巨函数上限，
 * 而"输入框里写什么、@ 了谁"是一块能整块搬走的东西 —— 它只跟输入卡自己的状态有关，
 * 不碰滚动、量宽、轮次这些外壳的事。
 *
 * 约定：**焦点始终留在 textarea**。提及浮层不抢焦点（`initialFocus` 默认不动），
 * 上下键与回车由 `useMentions.onKeyDown` 接管；没接管才轮到"发送"。
 */
import type { ClipboardEvent, KeyboardEvent, RefObject } from 'react'
import { Database, FileText, Pencil } from 'lucide-react'
import { useAgentStore } from '../../store/agentStore'
import { refLabel } from '../../lib/ai/refs'
import { MentionPicker } from './MentionPicker'
import { useMentions } from './useMentions'

export function ComposerInput({
  input,
  setInput,
  inputRef,
  editIndex,
  setEditIndex,
  attachmentsCount,
  queuedCount,
  streaming,
  onCancelEdit,
  onKeyDown,
  onPaste,
}: {
  input: string
  setInput: (next: string) => void
  inputRef: RefObject<HTMLTextAreaElement>
  editIndex: number | null
  setEditIndex: (index: number | null) => void
  attachmentsCount: number
  queuedCount: number
  streaming: boolean
  onCancelEdit: () => void
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void
  onPaste: (e: ClipboardEvent<HTMLTextAreaElement>) => void
}) {
  const refs = useAgentStore((s) => s.refs)
  const removeRef = useAgentStore((s) => s.removeRef)
  const mentions = useMentions({ text: input, setText: setInput, inputRef })

  return (
    <>
      {editIndex !== null && (
        <div className="agent__edit-bar" role="status">
          <Pencil size={13} aria-hidden="true" />
          <span>正在编辑历史消息</span>
          <button type="button" className="agent__edit-cancel" onClick={onCancelEdit}>
            取消
          </button>
        </div>
      )}

      {/* 已经挑中的 `@` 引用：发出去之前可以逐条摘掉；发出去之后落成气泡上那一行。 */}
      {refs.length > 0 && (
        <div className="agent__ref-list">
          {refs.map((ref) => {
            const Icon = ref.kind === 'dataset' ? Database : FileText
            return (
              <span key={`${ref.kind}:${ref.id}`} className="agent__ref-chip">
                <Icon size={12} strokeWidth={1.8} aria-hidden="true" />
                <span className="agent__ref-chip__name">{refLabel(ref)}</span>
                <button
                  type="button"
                  className="agent__ref-chip__remove"
                  aria-label={`移除引用 ${refLabel(ref)}`}
                  onClick={() => removeRef(ref.kind, ref.id)}
                >
                  ✕
                </button>
              </span>
            )
          })}
        </div>
      )}

      {/* `@` 提及的候选（锚在 textarea 上方；不抢焦点，键由 useMentions 接管）。 */}
      <MentionPicker
        anchor={inputRef}
        open={mentions.open}
        items={mentions.matches}
        active={mentions.active}
        onPick={mentions.pick}
        onHover={mentions.setActive}
        onClose={mentions.close}
      />

      <textarea
        ref={inputRef}
        className="agent__input"
        value={input}
        rows={1}
        aria-label="给助手发消息"
        placeholder={
          queuedCount > 0
            ? 'Cmd/Ctrl+Enter 插话发送全部排队消息'
            : streaming
              ? '生成中，回车会排队'
              : '描述你想做什么'
        }
        onChange={(e) => {
          // 兜底：拖放文本 / 输入法也可能塞进换行 —— 输入框里**永远不留 `\n`**。
          const next = e.target.value.replace(/\r?\n/g, ' ')
          setInput(next)
          // 刚敲下的 `@查询词` 决定菜单开不开。
          mentions.sync(next, e.target.selectionStart)
          // 清空输入且没有附件 / 引用 = 放弃这次编辑；历史本来就还在。
          if (editIndex !== null && next === '' && attachmentsCount === 0 && refs.length === 0) {
            setEditIndex(null)
          }
        }}
        onKeyDown={(e) => {
          // 菜单开着时方向键 / 回车属于菜单；否则才是发送。
          if (mentions.onKeyDown(e)) return
          onKeyDown(e)
        }}
        onKeyUp={(e) => {
          // 方向键挪回一个提及里 → 菜单重新出现（Esc / 选中之后不乱弹）。
          if (
            e.key === 'ArrowLeft' ||
            e.key === 'ArrowRight' ||
            e.key === 'Home' ||
            e.key === 'End'
          ) {
            mentions.sync(input, e.currentTarget.selectionStart)
          }
        }}
        onPaste={onPaste}
      />
    </>
  )
}
