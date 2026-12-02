/**
 * 轨迹面板（照 DSH 的账本）。
 *
 * **结构、类名、`data-*` 状态属性全部照设计稿**：
 * `section.agent-traj > __bar / __tl / __ledger > __split > (__pane > table | __details)`。
 * 一行 = 请求圆点 + 轮次小牌（仅轮首）+ 右对齐的 kind 槽位 + 一行内容。
 *
 * 这份 DOM 是"设计稿直译"，所以别再按 Eidon 的档位往上加一档字号 / 控件高 ——
 * 之前那一版就是那样走形的（20→24 的按钮、10→11 的标签、84→104 的事件列），
 * 见 `trajectory.css` 的文件头。
 */
import { useMemo, useState } from 'react'
import { Input } from '../../components/controls/Input'
import { Search, X } from 'lucide-react'
import type { ChatItem } from '../../lib/ai/transcript'
import { allStepKeys, buildTrajectory, planRows, stepKey } from '../../lib/ai/trajectoryView'
import { buildTimeline } from '../../lib/ai/trajectoryTimeline'
import { searchRecords } from '../../lib/ai/trajectoryInspect'
import { useEscapeKey } from '../../lib/useEscapeKey'
import { TrajectoryInspector } from './TrajectoryInspector'
import { Row } from './TrajectoryRow'
import { TrajectoryTimeline, type TrajectoryRange } from './TrajectoryTimeline'
import './trajectory.css'

export function TrajectoryPanel({
  items,
  onOpenImage,
}: {
  items: ChatItem[]
  /** 点图片缩略图：交给对话那一个灯箱（不在这里再实现一份）。 */
  onOpenImage: (src: string, alt: string) => void
}) {
  const model = useMemo(() => buildTrajectory(items), [items])
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedRequest, setSelectedRequest] = useState<number | null>(null)
  const [collapsedTurns, setCollapsedTurns] = useState<ReadonlySet<number>>(() => new Set())
  const [collapsedSteps, setCollapsedSteps] = useState<ReadonlySet<string>>(() => new Set())
  // 默认「序列投影」（设计稿 / DSH 的默认）：真实会话的空闲时间会把条挤成细线。
  const [sequence, setSequence] = useState(true)
  const [focus, setFocus] = useState<Set<string> | null>(null)
  const [range, setRange] = useState<TrajectoryRange | null>(null)

  const timeline = useMemo(() => buildTimeline(model.records), [model])

  const hits = useMemo(
    () => (query.trim() ? searchRecords(model.records, query) : null),
    [model, query],
  )

  const rows = useMemo(
    () => planRows(model, { turns: collapsedTurns, steps: collapsedSteps }),
    [model, collapsedTurns, collapsedSteps],
  )

  const shown = useMemo(() => {
    if (!hits) return rows
    const filtered = rows.filter((row) => hits.has(row.record.id))
    // 过滤后轮次边界要重算，否则分隔线与竖轨会落在空处。
    return filtered.map((row, i) => ({
      ...row,
      turnStart: i === 0 || filtered[i - 1].record.turn !== row.record.turn,
      turnEnd: i === filtered.length - 1 || filtered[i + 1].record.turn !== row.record.turn,
    }))
  }, [rows, hits])

  const selected = useMemo(
    () => (selectedId ? (model.records.find((record) => record.id === selectedId) ?? null) : null),
    [model, selectedId],
  )

  const allTurnsCollapsed = model.turns.length > 0 && collapsedTurns.size >= model.turns.length
  const stepKeys = useMemo(() => allStepKeys(model), [model])
  const allStepsCollapsed = stepKeys.length > 0 && stepKeys.every((key) => collapsedSteps.has(key))

  const toggleTurns = () => {
    setCollapsedTurns(allTurnsCollapsed ? new Set() : new Set(model.turns.map((turn) => turn.turn)))
    setCollapsedSteps(new Set())
    setSelectedId(null)
    setSelectedRequest(null)
  }

  const toggleSteps = () => {
    setCollapsedSteps(allStepsCollapsed ? new Set() : new Set(stepKeys))
    setCollapsedTurns(new Set())
    setSelectedId(null)
    setSelectedRequest(null)
  }

  const pickRequest = (request: number, recordId: string) => {
    setSelectedRequest((current) => (current === request ? null : request))
    setSelectedId(recordId)
  }

  const closeDetails = () => {
    setSelectedId(null)
    setSelectedRequest(null)
  }

  // Esc：先清选区，再关详情（设计稿的读法）。
  useEscapeKey(() => {
    if (range) {
      setRange(null)
      setFocus(null)
      return
    }
    if (selectedId) closeDetails()
  })

  return (
    <section className="agent-traj" aria-label="轨迹">
      {/* 顶栏的 context 已经是「轨迹」，这里不再写第二遍标题（One Action, One Place） */}
      <div className="agent-traj__bar" role="toolbar" aria-label="轨迹工具栏">
        <div className="agent-traj__actions">
          <button
            type="button"
            className="agent-traj__toggle"
            aria-pressed={!sequence}
            aria-label="实际时长"
            title={sequence ? '使用实际时长' : '使用等宽操作'}
            onClick={() => {
              setSequence((value) => !value)
              setRange(null)
              setFocus(null)
            }}
          >
            <svg
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
              className="agent-traj__toggle-icon"
            >
              <circle cx="8" cy="8" r="5.25" />
              <path d="M8 4.75V8l2.25 1.5" />
            </svg>
            时长
          </button>
          <button
            type="button"
            className="agent-traj__action"
            aria-pressed={allTurnsCollapsed}
            aria-label={allTurnsCollapsed ? '展开所有轮次' : '收起所有轮次'}
            title={allTurnsCollapsed ? '展开所有轮次' : '收起所有轮次'}
            onClick={toggleTurns}
          >
            <span className="agent-traj__action-icon" aria-hidden="true">
              {allTurnsCollapsed ? '⊞' : '⊟'}
            </span>
            轮次
          </button>
          <button
            type="button"
            className="agent-traj__action"
            aria-pressed={allStepsCollapsed}
            aria-label={allStepsCollapsed ? '展开所有调用' : '收起所有调用'}
            title={allStepsCollapsed ? '展开所有调用' : '收起所有调用'}
            onClick={toggleSteps}
          >
            <span className="agent-traj__action-icon" aria-hidden="true">
              {allStepsCollapsed ? '⊞' : '⊟'}
            </span>
            调用
          </button>
        </div>

        <div className="agent-traj__search">
          <Search size={13} className="agent-traj__search-icon" aria-hidden="true" />
          {/* 走 `Input` 原语（与右侧产物栏那枚搜索同一个件）：框由外面那层画，
              原语那一层只留语义与 caret —— 免得两处搜索长成两个样子。 */}
          <Input
            className="agent-traj__search-input"
            type="search"
            value={query}
            placeholder="搜索"
            aria-label="搜索轨迹"
            onChange={(event) => setQuery(event.target.value)}
          />
          {query ? (
            <button
              type="button"
              className="agent-traj__search-clear"
              aria-label="清除搜索"
              onClick={() => setQuery('')}
            >
              <X size={13} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      <TrajectoryTimeline
        model={timeline}
        sequence={sequence}
        selected={selectedId}
        matches={hits}
        range={range}
        onRange={setRange}
        onFocus={setFocus}
        onSelect={setSelectedId}
      />

      <div className="agent-traj__ledger">
        <div className="agent-traj__split">
          <div className="agent-traj__pane">
            {shown.length === 0 ? (
              <p className="agent-traj__empty">
                {items.length === 0 ? '还没有轨迹' : '没有匹配的记录'}
              </p>
            ) : (
              <table className="agent-traj__table">
                <colgroup>
                  <col className="agent-traj__col-event" />
                  <col />
                </colgroup>
                <tbody>
                  {shown.map((row) => (
                    <Row
                      key={`${row.record.id}:${row.collapsed ?? 'row'}`}
                      row={row}
                      selected={row.record.id === selectedId}
                      current={focus !== null && focus.size === 1 && focus.has(row.record.id)}
                      outside={focus !== null && focus.size > 1 && !focus.has(row.record.id)}
                      requestActive={
                        selectedRequest !== null && row.record.request === selectedRequest
                      }
                      onSelect={(id) => {
                        setSelectedId(id)
                        setSelectedRequest(null)
                      }}
                      onPickRequest={pickRequest}
                      onExpand={() => {
                        // 折叠行点一下是**展开**（DSH 的读法），不是打开详情。
                        if (row.collapsed === 'turn') {
                          setCollapsedTurns((prev) => {
                            const next = new Set(prev)
                            next.delete(row.record.turn)
                            return next
                          })
                          return
                        }
                        if (row.collapsed === 'step') {
                          setCollapsedSteps((prev) => {
                            const next = new Set(prev)
                            next.delete(stepKey(row.record.turn, row.record.step))
                            return next
                          })
                        }
                      }}
                    />
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {selected ? (
            <TrajectoryInspector
              record={selected}
              request={selectedRequest}
              onOpenImage={onOpenImage}
              onSelectTool={setSelectedId}
              onClose={closeDetails}
            />
          ) : null}
        </div>
      </div>
    </section>
  )
}
