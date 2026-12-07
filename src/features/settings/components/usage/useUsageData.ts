import { useQuery } from '@tanstack/react-query'
import { agentRunApi, type AgentRun, type TokenPoint } from '../../../../lib/agentSessionApi'
import { aiEndpointApi, type AiEndpoint } from '../../../../lib/aiEndpointApi'
import { queryKeys } from '../../../../lib/queryKeys'
import { loadTokenPoints } from '../../../../lib/tokenActivity'

/** 运行账本只保留最近 200 条（后端 MAX_RUNS）；用量页的「运行」按这最近一窗口数。 */
const RUN_LIMIT = 200

/** 用量页唯一的取数入口：token 点 + 运行账本 + 端点名（后两者失败不影响主数据）。 */
export function useUsageData(): {
  points: TokenPoint[]
  runs: AgentRun[]
  endpoints: AiEndpoint[]
  loading: boolean
  error: string | null
  retry: () => void
} {
  const query = useQuery({
    queryKey: queryKeys.tokenActivity(),
    queryFn: loadTokenPoints,
  })
  const runs = useQuery({
    queryKey: queryKeys.agentRuns(),
    queryFn: () => agentRunApi.list(undefined, RUN_LIMIT),
  })
  const endpoints = useQuery({
    queryKey: queryKeys.aiEndpoints(),
    queryFn: aiEndpointApi.list,
  })
  return {
    points: query.data ?? [],
    runs: runs.data ?? [],
    endpoints: endpoints.data ?? [],
    loading: query.isPending,
    error: query.error
      ? query.error instanceof Error
        ? query.error.message
        : '读取用量失败'
      : null,
    retry: () => {
      void query.refetch()
      void runs.refetch()
      void endpoints.refetch()
    },
  }
}
