import { useMemo } from 'react'
import type { TokenPoint } from '../../../../lib/agentSessionApi'
import { buildUsageReport } from '../../../../lib/usageStats'
import { SettingsSection } from '../SettingsSection'

/** 统计覆盖：三格数字 + 只在真有缺口时出现的一行事实。 */
export function UsageCoverage({ points }: { points: TokenPoint[] }) {
  const coverage = useMemo(() => buildUsageReport(points).coverage, [points])
  const items: [string, number][] = [
    ['未返回 Token', coverage.missingTokens],
    ['价格未知', coverage.unknownPrice],
    ['兜底模型', coverage.fallbackModel],
  ]
  const incomplete = items.some(([, n]) => n > 0)
  return (
    <SettingsSection title="统计覆盖">
      <div className="usage-coverage">
        {items.map(([label, value]) => (
          <div className="usage-coverage__item" key={label}>
            <span className="usage-coverage__num">{value}</span>
            <span className="usage-coverage__label">{label}</span>
          </div>
        ))}
      </div>
      {incomplete && (
        <p className="usage-coverage__note">旧运行缺少当次模型快照时，按会话当前模型估算。</p>
      )}
    </SettingsSection>
  )
}
