/**
 * 设置 → 记忆：助手跨会话记住的约定。
 *
 * 两件事**分成两块**（用户 2026-11-16 给的参考图 + "设置跟记忆本身没有分的特别开"）：
 * ① 设置（自动记忆的开关）；② 记忆本身（列表：条数 / 搜索 / 全部展开 / 一条一条看）。
 * 原来它们挤在同一张 `.ap-rows` 卡片里，开关看着像一条记忆的属相。
 *
 * 条目形态照主流 agent（ChatGPT 的 Saved memories、Windsurf 的 Memories、Claude 的项目记忆）：
 * 一行一条、**可展开、可改、可删**，来源标「自动」。不新造编辑能力之外的写入口：
 * 记忆仍然由对话里的助手写（`remember` / 轮末蒸馏），这里只做"看得见、能改、能删"。
 *
 * 数据走 TanStack（`memoryListQuery`），改 / 删完同时做两件事：
 * 1. 让列表重新拉（TanStack 失效）；
 * 2. 同步 `lib/ai/memory` 的进程内缓存 —— 下一轮对话的上下文读的是它，
 *    否则改掉 / 删掉的记忆还会按旧的注入一次。
 */
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ConfirmDialog } from '../../../components/modals/ConfirmDialog'
import { Switch } from '../../../components/controls/Switch'
import { agentMemoryApi, type AgentMemory } from '../../../lib/agentMemoryApi'
import { applyMemoryRemoved, applyMemoryUpdated } from '../../../lib/ai/memory'
import { memoryListQuery } from '../../../lib/memoryQueries'
import { queryKeys } from '../../../lib/queryKeys'
import { setMemorySettings, useMemorySettings } from '../../../lib/ai/memorySettings'
import { MemoryEntry } from './MemoryEntry'

export function MemoryPanel() {
  const client = useQueryClient()
  const settings = useMemorySettings()
  const query = useQuery(memoryListQuery)
  const [removing, setRemoving] = useState<AgentMemory | null>(null)
  /** 展开着的那几条（记忆多了不该一起铺开）。 */
  const [openIds, setOpenIds] = useState<string[]>([])
  /** 「全部展开 / 全部收起」——压过单条的展开状态。 */
  const [allOpen, setAllOpen] = useState(false)
  /** 正在编辑的那一条 + 草稿。 */
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [queryText, setQueryText] = useState('')

  const memories = query.data ?? []
  const keyword = queryText.trim().toLowerCase()
  /* 只过滤这份列表：不写库、不进 query 缓存（与产物栏那个搜索同一个口径）。 */
  const shown = keyword
    ? memories.filter((memory) => memory.text.toLowerCase().includes(keyword))
    : memories

  const refresh = () => client.invalidateQueries({ queryKey: queryKeys.memories() })

  const closeEditor = () => {
    setEditingId(null)
    setDraft('')
  }

  const startEdit = (memory: AgentMemory) => {
    setAllOpen(false)
    setOpenIds((ids) => (ids.includes(memory.id) ? ids : [...ids, memory.id]))
    setEditingId(memory.id)
    setDraft(memory.text)
  }

  const save = async () => {
    if (!editingId) return
    setSaving(true)
    try {
      const updated = await agentMemoryApi.update(editingId, draft)
      if (updated) applyMemoryUpdated(updated)
      closeEditor()
      await refresh()
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!removing) return
    await agentMemoryApi.remove(removing.id)
    applyMemoryRemoved(removing.id)
    if (editingId === removing.id) closeEditor()
    setRemoving(null)
    await refresh()
  }

  return (
    <>
      {/* ① 设置：这一页唯一的开关，单独一块。 */}
      <section className="ap-section mem-block">
        <div className="ap-section-head">
          <span className="ap-section-title">自动记忆</span>
          <p className="ap-section-desc">
            每 6 轮整理一次，把偏好与口径记成记忆（标「自动」，可随时改或删）。
          </p>
        </div>
        <div className="ap-rows">
          <div className="ap-row">
            <div className="ap-row__labels">
              <span className="ap-row__label">自动记住对话里的长期约定</span>
              <span className="ap-row__desc">
                关掉之后不再自动整理；已有的记忆照旧保留、照旧带上。
              </span>
            </div>
            <Switch
              checked={settings.autoDistill}
              onChange={(next) => setMemorySettings({ autoDistill: next })}
              label="自动记住对话里的长期约定"
            />
          </div>
        </div>
      </section>

      {/* ② 记忆本身：条数 / 搜索 / 全部展开 + 一条一条。 */}
      <section className="ap-section mem-block">
        <div className="ap-section-head">
          <span className="ap-section-title">已记住</span>
          <p className="ap-section-desc">助手记住的长期约定，之后每一轮都会带上。</p>
        </div>
        <div className="mem-card">
          <div className="mem-toolbar">
            <span className="mem-toolbar__scope">
              全局记忆
              <span className="mem-toolbar__count">{memories.length}</span>
            </span>
            <div className="mem-toolbar__right">
              <input
                type="search"
                className="mem-search"
                value={queryText}
                placeholder="搜索记忆"
                aria-label="搜索记忆"
                onChange={(event) => setQueryText(event.target.value)}
              />
              <button
                type="button"
                className="mem-toolbtn"
                onClick={() => setAllOpen((open) => !open)}
                disabled={memories.length === 0}
              >
                {allOpen ? '全部收起' : '全部展开'}
              </button>
            </div>
          </div>
          {query.isPending && <div className="mem-empty">加载中…</div>}
          {query.isError && (
            <div className="mem-empty">
              读不到记忆：{query.error instanceof Error ? query.error.message : '未知错误'}
            </div>
          )}
          {!query.isPending && !query.isError && memories.length === 0 && (
            <div className="mem-empty">还没有记忆。在对话里说「记住…」，它会出现在这里。</div>
          )}
          {!query.isPending && !query.isError && memories.length > 0 && shown.length === 0 && (
            <div className="mem-empty">没有匹配的记忆</div>
          )}
          {shown.length > 0 && (
            <ul className="mem-list">
              {shown.map((memory) => (
                <MemoryEntry
                  key={memory.id}
                  memory={memory}
                  open={allOpen || openIds.includes(memory.id) || editingId === memory.id}
                  editing={editingId === memory.id}
                  draft={draft}
                  saving={saving}
                  onToggle={() => {
                    /* 正在编辑的那条点标题 = 收起编辑器（草稿丢掉，和"取消"一致）。 */
                    if (editingId === memory.id) closeEditor()
                    setOpenIds((ids) =>
                      ids.includes(memory.id)
                        ? ids.filter((id) => id !== memory.id)
                        : [...ids, memory.id],
                    )
                  }}
                  onEdit={() => startEdit(memory)}
                  onDraft={setDraft}
                  onCancel={closeEditor}
                  onSave={() => void save()}
                  onRemove={() => setRemoving(memory)}
                />
              ))}
            </ul>
          )}
        </div>
      </section>

      {removing && (
        <ConfirmDialog
          title="删掉这条记忆"
          message={removing.text}
          danger
          confirmLabel="删掉"
          onClose={() => setRemoving(null)}
          onConfirm={remove}
        />
      )}
    </>
  )
}
