import { useState } from 'react'
import { Tabs } from '../../../../components/controls/Tabs'
import type { TokenPoint } from '../../../../lib/agentSessionApi'
import { TOKEN_ACTIVITY_MODES, type TokenActivityMode } from '../../../../lib/tokenActivity'
import { SettingsSection } from '../SettingsSection'
import { TokenActivity } from '../TokenActivity'

/** Token 活动：12 个月热力图 + 每日 / 每周 / 累计三档。 */
export function UsageActivity({ points }: { points: TokenPoint[] }) {
  const [mode, setMode] = useState<TokenActivityMode>('daily')
  return (
    <SettingsSection
      title="Token 活动"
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
        </div>
      </div>
    </SettingsSection>
  )
}
