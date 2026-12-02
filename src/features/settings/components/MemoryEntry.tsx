import { ChevronRight, Pencil, Trash2 } from 'lucide-react'
import { Button } from '../../../components/controls/Button'
import { IconButton } from '../../../components/controls/IconButton'
import type { AgentMemory } from '../../../lib/agentMemoryApi'
import { relativeTimeFromSeconds } from '../../../lib/time'

/**
 * 记忆列表里的一条（设置 → 记忆）。
 *
 * 形态照主流 agent 的「保存的记忆」那一档（ChatGPT 的 Saved memories / Windsurf 的
 * Memories / Claude 的项目记忆）：**一行一条、可展开、可改可删**。
 * 用户 2026-11-16 给的参考图就是这个结构（标题 + 来源标记 + 时间 + 展开箭头 + 编辑 / 删除）。
 *
 * 为什么要有展开：记忆一条最多 500 字，全铺开时列表没法扫读 —— 收起时只留**首行**
 * （记忆通常是"一句约定"，首行就是它），展开才看全文。
 *
 * 标题取首行、不另存一个 `title` 字段：记忆是助手写的短句，标题再存一份就会和正文
 * 各说一套（改正文忘了改标题）。这里"标题"永远只是正文的第一行。
 */
export function MemoryEntry({
  memory,
  open,
  editing,
  draft,
  saving,
  onToggle,
  onEdit,
  onDraft,
  onCancel,
  onSave,
  onRemove,
}: {
  memory: AgentMemory
  open: boolean
  editing: boolean
  draft: string
  saving: boolean
  onToggle: () => void
  onEdit: () => void
  onDraft: (next: string) => void
  onCancel: () => void
  onSave: () => void
  onRemove: () => void
}) {
  const firstLine = memory.text.split('\n')[0] ?? memory.text
  return (
    <li className={`mem-item${open ? ' mem-item--open' : ''}`}>
      <div className="mem-item__head">
        {/* 标题那截才是按钮（行里还有编辑 / 删除两枚按钮，按钮不许套按钮）。 */}
        <button type="button" className="mem-item__toggle" aria-expanded={open} onClick={onToggle}>
          <ChevronRight size={14} className="mem-item__chevron" aria-hidden="true" />
          <span className="mem-item__title">{firstLine}</span>
        </button>
        <span className="mem-item__meta">
          {memory.source === 'auto' && <span className="mem-item__tag">自动</span>}
          <span className="mem-item__time">{relativeTimeFromSeconds(memory.updated_at)}</span>
        </span>
        <span className="mem-item__actions">
          <IconButton label="编辑这条记忆" size="sm" onClick={onEdit}>
            <Pencil size={13} strokeWidth={1.8} aria-hidden="true" />
          </IconButton>
          <IconButton label="删掉这条记忆" variant="danger" size="sm" onClick={onRemove}>
            <Trash2 size={13} strokeWidth={1.8} aria-hidden="true" />
          </IconButton>
        </span>
      </div>
      {open && (
        <div className="mem-item__body">
          {editing ? (
            <>
              <textarea
                className="mem-item__editor"
                value={draft}
                rows={3}
                maxLength={500}
                aria-label="记忆内容"
                onChange={(event) => onDraft(event.target.value)}
              />
              <div className="mem-item__editor-actions">
                <Button variant="ghost" size="sm" onClick={onCancel}>
                  取消
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={saving || draft.trim() === ''}
                  onClick={onSave}
                >
                  保存
                </Button>
              </div>
            </>
          ) : (
            <p className="mem-item__text">{memory.text}</p>
          )}
        </div>
      )}
    </li>
  )
}
