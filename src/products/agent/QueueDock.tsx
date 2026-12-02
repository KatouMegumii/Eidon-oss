/**
 * 输入框上方的**排队消息** dock（逐条复刻 DSH 的 `QueueDock`，用户 2026-10-20）。
 *
 * 结构照 DSH：
 *   · 一条时：直接一行 —— 行首队列图标 + 单行预览 + 三枚管理键；
 *   · 多条时：第一行是「N 条排队消息」的可折叠头（头上有队列图标与箭头），下面是逐行。
 *     **默认收起**（DSH 的 `collapsed = true`），点箭头展开；编辑时强制展开。
 *
 * 每行三枚键，与 DSH 对齐：**编辑（行内改）· 删除 · 插话（↑，仅生成中可用）**。
 * 之前那枚「送回输入框」已经去掉 —— DSH 没有这个动作，编辑是在队列里就地改的。
 *
 * 队列里每一行都只有**单行预览**（超出省略），整块超过 180px 才在框里滚动
 * （`max-height: 180px`，DSH 同）。
 */
import { useEffect, useId, useState } from 'react'
import { ArrowUp, Check, ChevronDown, ChevronUp, List, SquarePen, Trash2, X } from 'lucide-react'
import type { QueuedMessage } from '../../store/agentStore'

interface QueueDockProps {
  items: readonly QueuedMessage[]
  /** 生成中才允许"插话"（否则没有可注入的那一轮）。 */
  running: boolean
  /** 保存编辑后的文字（只对纯文本行开放）。 */
  onEdit: (index: number, text: string) => void
  onRemove: (index: number) => void
  onSteer: (index: number) => void
}

export function QueueDock({ items, running, onEdit, onRemove, onSteer }: QueueDockProps) {
  const [collapsed, setCollapsed] = useState(true)
  const [editing, setEditing] = useState<{ index: number; text: string } | null>(null)
  const listId = useId()

  // 只画**有内容**的行（有文字或有图片）：pi 偶尔会排进一条取不到内容的内部消息，
  // 留一行空白等于画了个空盒子。下标仍用原始下标，删除/编辑/插话不会串位。
  const rows = items
    .map((item, index) => ({ item, index }))
    .filter((row) => row.item.text.trim() !== '' || row.item.images.length > 0)
  const rowCount = rows.length
  const multiple = rowCount > 1
  /** 一条常显；多条默认收起；编辑中强制展开（照 DSH 的 `listVisible`）。 */
  const open = rowCount === 1 || !collapsed || editing !== null

  // 队列被清空 / 被这一轮消费掉时，收起状态与编辑目标一起复位。
  useEffect(() => {
    if (rowCount === 0 && !collapsed) setCollapsed(true)
    if (editing !== null && editing.index >= items.length) setEditing(null)
  }, [rowCount, collapsed, editing, items.length])

  if (rowCount === 0) return null

  const save = () => {
    if (editing === null) return
    const text = editing.text.trim()
    if (text === '') return
    onEdit(editing.index, text)
    setEditing(null)
  }

  return (
    <div className="agent__queue" data-queue-dock="">
      <div className="agent__queue-panel">
        {multiple && (
          <button
            type="button"
            className="agent__queue-header"
            aria-controls={listId}
            aria-expanded={open}
            // 编辑中头不能点：一收一展会把正在改的那行藏起来（DSH 同）。
            disabled={editing !== null}
            onClick={() => setCollapsed((value) => !value)}
          >
            <span className="agent__queue-lead" aria-hidden="true">
              <List size={14} />
            </span>
            <span className="agent__queue-count">{rowCount} 条排队消息</span>
            {open ? (
              <ChevronDown className="agent__queue-chevron" size={14} aria-hidden="true" />
            ) : (
              <ChevronUp className="agent__queue-chevron" size={14} aria-hidden="true" />
            )}
          </button>
        )}

        {open && (
          <ul className="agent__queue-list" id={listId}>
            {rows.map(({ item, index }) => {
              const isEditing = editing?.index === index
              // 带图片的队列项不给编辑（DSH：包含非文本内容，暂不支持编辑）。
              const editable = item.images.length === 0
              return (
                <li className="agent__queue-row" key={item.timestamp ?? index}>
                  {/* 行首图标只在**单条**时出现（多条时它已经在可折叠头上，照 DSH）。 */}
                  {!multiple && (
                    <span className="agent__queue-lead" aria-hidden="true">
                      <List size={14} />
                    </span>
                  )}

                  {!isEditing && item.images.length > 0 && (
                    <span className="agent__queue-thumbs">
                      {item.images.map((image, i) => (
                        <img
                          key={i}
                          className="agent__queue-thumb"
                          src={`data:${image.mimeType};base64,${image.data}`}
                          alt="排队消息图片"
                        />
                      ))}
                    </span>
                  )}

                  {isEditing ? (
                    <input
                      className="agent__queue-edit"
                      value={editing.text}
                      aria-label="编辑排队消息"
                      autoFocus
                      onChange={(e) => setEditing({ index, text: e.target.value })}
                      onKeyDown={(e) => {
                        // Enter 保存 / Esc 取消：队列里的编辑只该有这两个出口。
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          save()
                        } else if (e.key === 'Escape') {
                          e.preventDefault()
                          setEditing(null)
                        }
                      }}
                    />
                  ) : (
                    <span className="agent__queue-preview">{item.text}</span>
                  )}

                  <div className="agent__queue-actions">
                    {isEditing ? (
                      <>
                        <button
                          type="button"
                          className="agent__queue-action"
                          aria-label="保存排队消息"
                          data-tooltip="保存"
                          disabled={editing.text.trim() === ''}
                          onClick={save}
                        >
                          <Check size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="agent__queue-action"
                          aria-label="取消编辑"
                          data-tooltip="取消"
                          onClick={() => setEditing(null)}
                        >
                          <X size={14} aria-hidden="true" />
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="agent__queue-action"
                          aria-label="编辑排队消息"
                          data-tooltip={editable ? '编辑' : '包含非文本内容，暂不支持编辑'}
                          disabled={!editable}
                          onClick={() => setEditing({ index, text: item.text })}
                        >
                          <SquarePen size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="agent__queue-action"
                          aria-label="删除排队消息"
                          data-tooltip="删除"
                          onClick={() => onRemove(index)}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="agent__queue-action"
                          aria-label="插话发送"
                          data-tooltip={running ? '插话发送（不打断这一轮）' : '仅运行中可插话发送'}
                          disabled={!running}
                          onClick={() => onSteer(index)}
                        >
                          <ArrowUp size={14} aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
