/**
 * 账本的一行（轨迹设计稿的 `renderRows`）。
 *
 * 一行 = 轮次小牌（仅轮首）+ 竖轨 + 选中轨 + 请求圆点 + 右对齐的 kind 槽位 + 一行内容。
 * 折叠行（整轮 / 单步）不出 kind 槽位，内容换成 `… 摘要`，点一下是**展开**不是开详情。
 *
 * `data-*` 全是设计稿里的名字（`data-turn-start` / `data-selected` / `data-collapsed-summary`
 * / `data-focus` / `data-error`），样式表按它们选择 —— 改名等于把样式表打断。
 */
import { formatCompactDuration } from '../../lib/ai/sessionStats'
import type { TrajectoryRow } from '../../lib/ai/trajectoryView'
import { KIND_ICON, KIND_LABEL } from './trajectoryKinds'

export function Row({
  row,
  selected,
  current,
  outside,
  requestActive,
  onSelect,
  onPickRequest,
  onExpand,
}: {
  row: TrajectoryRow
  selected: boolean
  /** 选区只落在一行上：它提亮（设计稿的 `data-focus='current'`）。 */
  current: boolean
  /** 选区之外的行：压暗，不隐藏（保留上下文）。 */
  outside: boolean
  requestActive: boolean
  onSelect: (id: string) => void
  onPickRequest: (request: number, recordId: string) => void
  /** 折叠行点一下：展开（不是打开详情）。 */
  onExpand: () => void
}) {
  const { record, collapsed } = row
  const activate = () => {
    if (collapsed) onExpand()
    else onSelect(record.id)
  }

  return (
    <tr
      className="agent-traj__row"
      data-kind={record.kind}
      data-id={record.id}
      data-turn-start={row.turnStart ? 'true' : undefined}
      data-turn-end={row.turnEnd ? 'true' : undefined}
      data-collapsed-summary={collapsed}
      data-selected={selected ? 'true' : undefined}
      data-focus={current ? 'current' : outside ? 'outside' : undefined}
      data-error={record.error ? 'true' : undefined}
      tabIndex={0}
      aria-label={collapsed ? `展开：${row.summary}` : `${KIND_LABEL[record.kind]}：${record.text}`}
      onClick={activate}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        activate()
      }}
    >
      <td className="agent-traj__event">
        {row.turnStart ? (
          <span className="agent-traj__turn" aria-label={`第 ${record.turn} 轮`}>
            <span className="agent-traj__turn-full">第 {record.turn} 轮</span>
            <span className="agent-traj__turn-compact">#{record.turn}</span>
          </span>
        ) : null}
        <span className="agent-traj__rail" aria-hidden="true" />
        {selected ? <span className="agent-traj__sel" aria-hidden="true" /> : null}

        {record.kind === 'assistant' && record.request > 0 && !collapsed ? (
          <button
            type="button"
            className="agent-traj__dot"
            aria-label={`请求 #${record.request}`}
            aria-pressed={requestActive}
            data-req={record.request}
            data-id={record.id}
            // 共享 tooltip（11px / 500ms 延迟）；原来自写了一个 9px 的气泡，不符合 tooltip 契约。
            data-tooltip={`请求 #${record.request}`}
            data-request-status={record.error ? 'error' : undefined}
            onClick={(event) => {
              event.stopPropagation()
              onPickRequest(record.request, record.id)
            }}
          />
        ) : null}

        {collapsed ? null : (
          <div className="agent-traj__event-inner">
            <span className="agent-traj__kind-slot">
              <span
                className={`agent-traj__kind agent-traj__kind--${record.kind}`}
                data-role-kind={record.kind}
              >
                <span className="agent-traj__kind-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none">
                    <path d={KIND_ICON[record.kind]} />
                  </svg>
                </span>
                <span className="agent-traj__kind-label">{KIND_LABEL[record.kind]}</span>
              </span>
            </span>
          </div>
        )}
      </td>

      <td className="agent-traj__content">
        {collapsed ? (
          <span className="agent-traj__fold">
            <span className="agent-traj__fold-ellipsis" aria-hidden="true">
              …
            </span>
            <span className="agent-traj__fold-text">{row.summary}</span>
          </span>
        ) : record.kind === 'tool' ? (
          <span className="agent-traj__result">
            <span className="agent-traj__result-req">
              <span className="agent-traj__tool-name">{record.tool?.name}</span>
              <span className="agent-traj__tool-args">{record.argsText}</span>
            </span>
            <span className="agent-traj__tool-res">
              <span className="agent-traj__arrow" aria-hidden="true">
                →
              </span>
              <span
                className="agent-traj__tool-text"
                data-error={record.error ? 'true' : undefined}
              >
                {record.tool?.status === 'running' ? '运行中…' : record.resultText}
              </span>
              {record.durationMs ? (
                <span className="agent-traj__meta">{` ${formatCompactDuration(record.durationMs)}`}</span>
              ) : null}
            </span>
          </span>
        ) : (
          <span className="agent-traj__text">{record.text}</span>
        )}
      </td>
    </tr>
  )
}
