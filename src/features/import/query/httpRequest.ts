import type { HttpRequestSpec } from '../../../lib/dataConnectionApi'

/** HTTP API 导入的请求（表单的值，以 JSON 存进来源快照）。 */
export const DEFAULT_HTTP_REQUEST: HttpRequestSpec = {
  method: 'GET',
  path: '',
  params: [],
  records_path: '',
  pagination: { type: 'none' },
}

/** 来源快照 / 上次填的 JSON → 表单的值；读不出来就从空表单开始。 */
export function parseHttpRequest(raw: string): HttpRequestSpec {
  try {
    const v = JSON.parse(raw) as Partial<HttpRequestSpec>
    if (!v || typeof v !== 'object') return DEFAULT_HTTP_REQUEST
    return { ...DEFAULT_HTTP_REQUEST, ...v, params: Array.isArray(v.params) ? v.params : [] }
  } catch {
    return DEFAULT_HTTP_REQUEST
  }
}
