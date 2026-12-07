import { ErrorState } from '../../components/states/ErrorState'
import { LoadingState } from '../../components/states/LoadingState'
import { SettingsWidePage } from './components/SettingsWidePage'
import { UsageActivity } from './components/usage/UsageActivity'
import { UsageCoverage } from './components/usage/UsageCoverage'
import { UsageKpis } from './components/usage/UsageKpis'
import { UsageModels } from './components/usage/UsageModels'
import { useUsageData } from './components/usage/useUsageData'
import './usage.css'

/** 设置 · 用量：五格读数 / Token 活动 / 模型明细 / 统计覆盖。 */
export default function SettingsUsagePage() {
  const { points, runs, endpoints, loading, error, retry } = useUsageData()
  return (
    <SettingsWidePage>
      {error ? (
        <ErrorState message={error} onRetry={retry} />
      ) : loading ? (
        <LoadingState />
      ) : (
        <>
          <UsageKpis points={points} />
          <UsageActivity points={points} />
          <UsageModels points={points} runs={runs} endpoints={endpoints} />
          <UsageCoverage points={points} />
        </>
      )}
    </SettingsWidePage>
  )
}
