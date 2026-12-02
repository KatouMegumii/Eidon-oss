import { useState } from 'react'
import { ContextNameChip } from '../../components/controls/ContextNameChip'
import { Button } from '../../components/controls/Button'
import { Skeleton } from '../../components/states/Skeleton'
import { Modal } from '../../components/modals/Modal'
import { useAgentStore } from '../../store/agentStore'

/**
 * 会话名那一枚（用户 2026-11-09："会话也跟页面标题一样，可以在 context 重命名，样式也一样"）。
 *
 * 与页面名 / 数据集名**同一件东西**：`ContextNameChip`（点名字 → 就地输入 → ✓ / ✕），
 * 提交后走**同一个二次确认**（`Modal` + 取消 / 重命名），落库走 store 的 `renameSession`
 * （它自己会刷新列表缓存并更新当前这段的 `sessionTitle`）。
 *
 * 落点有两处，都用这一份：
 * - 整屏对话页：外壳顶栏的 context（`ConversationTopbar` 注入）；
 * - 四栏那一屏：对话栏头（`app/ChatCanvasSplit`，那一屏没有外壳顶栏）。
 *
 * 没有会话 id（`/chat` 新建对话那一屏）时什么都不能改 —— 那一屏本来也不画顶栏。
 */
export function SessionNameChip({
  sessionId,
  title,
  className,
}: {
  /** `undefined` = 还没落库的新对话：没有可改的名字。 */
  sessionId: string | undefined
  /** 当前标题（空 = 「对话」）。 */
  title: string
  /** 追加类名（四栏栏头那枚标题用 `.ws-split-head__title`）。 */
  className?: string
}) {
  const renameSession = useAgentStore((s) => s.renameSession)
  /** store 里现在接着的是哪一段（地址变了、store 还没切过去 = 标题还是**上一段**的缓存）。 */
  const loadedSessionId = useAgentStore((s) => s.sessionId)
  const name = title || '对话'
  const [renaming, setRenaming] = useState(false)
  /** 待确认的新名字（`null` = 没有弹窗）。与页面 / 数据集同一条流程。 */
  const [confirming, setConfirming] = useState<string | null>(null)

  if (!sessionId) return null
  /**
   * 地址里这一段还没接上：现在这个 `title` 是**上一个会话**的缓存，先摆框架
   * （用户 2026-11-19："打开新会话的时候会话标题还是缓存的上一个会话的，也改成框架式的"）。
   * 这一段接上（`loadedSessionId === sessionId`）就换回真名字。
   */
  if (loadedSessionId !== sessionId) {
    return (
      <span
        className={`ws-context-name ws-context-name--pending${className ? ` ${className}` : ''}`}
        role="status"
        aria-label="会话载入中"
        aria-busy="true"
      >
        <Skeleton className="skel-name" style={{ width: 96, height: 13 }} />
      </span>
    )
  }

  return (
    <>
      <ContextNameChip
        name={name}
        renaming={renaming}
        ariaLabel="会话名称"
        className={className}
        onStartRename={() => setRenaming(true)}
        onCancelRename={() => setRenaming(false)}
        onSubmitRename={(next) => {
          const trimmed = next.trim()
          // 没改（或空）→ 直接退出编辑，不弹二次确认、不发请求。
          if (!trimmed || trimmed === name) {
            setConfirming(null)
            setRenaming(false)
            return
          }
          setConfirming(trimmed)
        }}
      />

      {confirming && (
        <Modal
          title="确认重命名"
          onClose={() => {
            setConfirming(null)
            setRenaming(false)
          }}
        >
          <p className="modal-form__hint">
            将「{name}」重命名为「{confirming}」？
          </p>
          <div className="modal-form__actions">
            <Button
              variant="secondary"
              onClick={() => {
                setConfirming(null)
                setRenaming(false)
              }}
            >
              取消
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                const next = confirming
                setConfirming(null)
                setRenaming(false)
                void renameSession(sessionId, next)
              }}
            >
              重命名
            </Button>
          </div>
        </Modal>
      )}
    </>
  )
}
