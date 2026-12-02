import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Tabs } from '../../../components/controls/Tabs'
import { formatCnTokens } from '../../../lib/ai/sessionStats'
import { queryKeys } from '../../../lib/queryKeys'
import {
  loadTokenPoints,
  TOKEN_ACTIVITY_MODES,
  usageByModel,
  type TokenActivityMode,
} from '../../../lib/tokenActivity'
import type { TokenPoint } from '../../../lib/agentSessionApi'
import { SettingsSection } from './SettingsSection'
import { TokenActivity } from './TokenActivity'

/**
 * 设置 → 用量：本机用户自己的 Token 用量（与身份、端点无关，公开版也有）。
 * 粒度切换放在块标题右侧；热力图下面是最近 30 天按模型的合计（费用只在算得出时显示）。
 */
const EMPTY_POINTS: TokenPoint[] = []

export function UsageSection() {
  const [mode, setMode] = useState<TokenActivityMode>('daily')
  const tokens = useQuery({ queryKey: queryKeys.tokenActivity(), queryFn: loadTokenPoints })
  const points = tokens.data ?? EMPTY_POINTS
  const byModel = useMemo(() => usageByModel(points), [points])

  return (
    <SettingsSection
      title="用量"
      action={
        <Tabs
          items={TOKEN_ACTIVITY_MODES}
          value={mode}
          onChange={setMode}
          className="token__tabs"
          itemClassName="token__tab"
          activeClassName="token__tab--on"
          ariaLabel="用量统计粒度"
        />
      }
    >
      <div className="ap-rows">
        <div className="ap-row info-token-row">
          <TokenActivity points={points} mode={mode} />
          {tokens.error ? (
            <p className="token__note token__note--error">
              读取用量失败：
              {tokens.error instanceof Error ? tokens.error.message : String(tokens.error)}
            </p>
          ) : null}
        </div>
        {byModel.map((u) => (
          <div className="ap-row usage-model" key={u.model}>
            <span className="usage-model__name" title={u.model}>
              {u.model}
            </span>
            <span className="usage-model__num">{formatCnTokens(u.tokens)}</span>
            <span className="usage-model__num usage-model__cost">
              {u.cost ? `$${u.cost.toFixed(2)}` : ''}
            </span>
          </div>
        ))}
      </div>
    </SettingsSection>
  )
}
