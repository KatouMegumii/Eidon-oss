/**
 * 「目标」编辑卡（P1，2026-11-13）。
 *
 * 一句话、跨轮有效；保存时才写库（`agent_session_set_goal`）。没有会话（还没发过第一条
 * 消息）时先留在内存，`useGoalSync` 会在会话建出来的那一刻补存。
 */
import { useEffect, useState } from 'react'
import { Button } from '../../components/controls/Button'
import { Input } from '../../components/controls/Input'
import { Modal } from '../../components/modals/Modal'
import { agentSessionApi } from '../../lib/agentSessionApi'
import { MAX_GOAL_CHARS, normalizeGoalInput, setGoalEditing, setGoalValue } from '../../lib/ai/goal'
import { useAgentStore } from '../../store/agentStore'
import { useGoal, useGoalEditing } from './useGoal'

export function GoalDialog() {
  const goal = useGoal()
  const editing = useGoalEditing()
  const sessionId = useAgentStore((s) => s.sessionId)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!editing) return
    setDraft(goal ?? '')
    setError(null)
  }, [editing, goal])

  if (!editing) return null

  const submit = async (value: string | null) => {
    setSaving(true)
    setError(null)
    // 先落界面（模块里的目标立即生效），再把库补上；写库失败就把卡片拉回来。
    setGoalValue(value)
    setGoalEditing(false)
    if (!sessionId) {
      setSaving(false)
      return
    }
    try {
      await agentSessionApi.setGoal(sessionId, value)
    } catch (err) {
      setGoalEditing(true)
      setError(err instanceof Error ? err.message : '没保存上')
    } finally {
      setSaving(false)
    }
  }

  const onSave = (e: React.FormEvent) => {
    e.preventDefault()
    const normalized = normalizeGoalInput(draft)
    if ('error' in normalized) {
      setError(normalized.error)
      return
    }
    void submit(normalized.goal)
  }

  return (
    <Modal title="目标" onClose={() => setGoalEditing(false)}>
      <form onSubmit={onSave} className="modal-form">
        <div className="modal-form__field">
          <label className="modal-form__label" htmlFor="agent-goal-input">
            内容
          </label>
          <Input
            id="agent-goal-input"
            variant="form"
            value={draft}
            autoFocus
            maxLength={MAX_GOAL_CHARS}
            placeholder="这段对话想达成什么"
            onChange={(e) => setDraft(e.target.value)}
          />
        </div>
        {error && <p className="modal-form__error">{error}</p>}
        <div className="modal-form__actions">
          {goal && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => void submit(null)}
              disabled={saving}
            >
              清除
            </Button>
          )}
          <Button type="button" variant="secondary" onClick={() => setGoalEditing(false)}>
            取消
          </Button>
          <Button type="submit" variant="primary" disabled={saving}>
            {saving ? '保存中…' : '保存'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
