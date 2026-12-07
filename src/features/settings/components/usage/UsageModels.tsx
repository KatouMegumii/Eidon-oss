import { useMemo, useState } from 'react'
import { Tabs } from '../../../../components/controls/Tabs'
import type { AgentRun, TokenPoint } from '../../../../lib/agentSessionApi'
import { formatCnTokens } from '../../../../lib/ai/sessionStats'
import { buildUsageReport, type UsageRange } from '../../../../lib/usageStats'
import type { AiEndpoint } from '../../../../lib/aiEndpointApi'
import { SettingsSection } from '../SettingsSection'

const RANGES: { id: UsageRange; label: string }[] = [
  { id: 'today', label: '今日' },
  { id: 'week', label: '本周' },
  { id: 'all', label: '全部' },
]

/** 模型明细：时间切换 + 模型 / 缓存 / 费用 / Token + 占比条。 */
export function UsageModels({
  points,
  runs,
  endpoints,
}: {
  points: TokenPoint[]
  runs: AgentRun[]
  endpoints: AiEndpoint[]
}) {
  const [range, setRange] = useState<UsageRange>('all')
  const rows = useMemo(
    () => buildUsageReport(points, new Date(), range, runs, endpoints).models,
    [points, range, runs, endpoints],
  )
  const hasCost = rows.some((r) => r.cost != null)
  const max = rows.reduce((m, r) => Math.max(m, r.tokens), 0)
  const rowClass = `usage-model${hasCost ? '' : ' usage-model--no-cost'}`

  return (
    <SettingsSection
      title="模型明细"
      action={
        <Tabs
          items={RANGES}
          value={range}
          onChange={setRange}
          className="token__tabs"
          itemClassName="token__tab"
          activeClassName="token__tab--on"
          ariaLabel="模型用量时间范围"
        />
      }
    >
      {hasCost && (
        <p className="usage-models__note">费用全部为预估；未知价格只计 Token，不计费用。</p>
      )}
      {rows.length === 0 ? (
        <p className="usage-models__empty">还没有用量</p>
      ) : (
        <div className="ap-rows">
          <div className={`${rowClass} usage-model--head`} aria-hidden="true">
            <div className="usage-model__row">
              <span>模型</span>
              <span>来源</span>
              <span>运行</span>
              <span>缓存</span>
              {hasCost && <span>费用</span>}
              <span>Token</span>
            </div>
          </div>
          {rows.map((r) => {
            const share = max > 0 ? (r.tokens / max) * 100 : 0
            const cacheShare = r.tokens > 0 ? (r.cacheRead / r.tokens) * 100 : 0
            return (
              <div className={rowClass} key={r.model}>
                <div className="usage-model__row">
                  <span className="usage-model__name" title={r.model}>
                    {r.model}
                  </span>
                  <span className="usage-model__source" title={r.source ?? '来源未知'}>
                    {r.source ?? '—'}
                  </span>
                  <span className="usage-model__runs" title="最近 200 次运行">
                    {r.runs == null ? '—' : `${r.runs} 次`}
                  </span>
                  <span className="usage-model__cache" title="缓存命中率">
                    {r.cacheHitPercent == null ? '—' : `${r.cacheHitPercent}%`}
                  </span>
                  {hasCost && (
                    <span className="usage-model__cost" title="估算费用">
                      {r.cost == null ? '—' : `$${r.cost.toFixed(2)}`}
                    </span>
                  )}
                  <span className="usage-model__tokens" title="Token 合计">
                    {formatCnTokens(r.tokens)}
                  </span>
                </div>
                <div className="usage-model__track" aria-hidden="true">
                  <span className="usage-model__fill" style={{ width: `${share}%` }}>
                    <span className="usage-model__cache-fill" style={{ width: `${cacheShare}%` }} />
                  </span>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </SettingsSection>
  )
}
