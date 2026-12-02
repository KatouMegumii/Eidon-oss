/**
 * 把端点的原始报错收成一句人话。
 *
 * 为什么需要：以前一条 `internal error: GET http://…/v1/models -> 401 Unauthorized:
 * {"error":{"message":"Invalid or expired API key",…}}（95 字符）` 会整段摊在对话中间，
 * 既盖住了界面，也要求用户自己去读 JSON 才知道该怎么办。
 *
 * 口径（本仓「少写文字」）：
 * - **常态只写一句事实**（"端点鉴权失败"），不写指路话（"你该去配置 token"）；
 * - **原始报文不丢**，收进 `detail`，由界面挂在 tooltip 上 —— 排障时才看。
 */

export interface FriendlyError {
  /** 一句话：是什么没成。 */
  summary: string
  /** 原始报文（完整保留，挂 tooltip）。 */
  detail: string
  /**
   * 一个短码，给界面右侧的等宽小字（照 DSH 的 `turnErrorCode`）。
   * 能判定 HTTP 状态就用状态码；超时/网络用类别；认不出来就不编。
   */
  code?: string
}

/** 从报文里挑出能判定的那几种；认不出来就只给一个不撒谎的概括。 */
export function friendlyError(raw: string): FriendlyError {
  const text = raw.trim()
  const status = /->\s*(\d{3})/.exec(text)?.[1]

  if (status === '401' || status === '403' || /Unauthorized|Invalid or expired/i.test(text)) {
    return { summary: '端点鉴权失败', detail: text, code: status ?? 'AUTH' }
  }
  if (status === '429' || /rate.?limit/i.test(text)) {
    return { summary: '端点限流，稍后再试', detail: text, code: status ?? 'RATE_LIMIT' }
  }
  if (status && status.startsWith('5')) {
    return { summary: `端点出错（${status}）`, detail: text, code: status }
  }
  if (/timed?\s?out|timeout/i.test(text)) {
    return { summary: '请求超时', detail: text, code: 'TIMEOUT' }
  }
  if (/network|failed to fetch|dns|connect/i.test(text)) {
    return { summary: '连不上端点', detail: text, code: 'NETWORK' }
  }
  // pi 的"我还在处理"：不是这一轮跑挂了，是消息赶在收尾的空档里（2026-11-18 用户撞上）。
  // store 现在会把它改判成排队，这里只做兜底 —— 万一从别的入口冒出来，也别冤枉这一轮。
  if (/already processing/i.test(text)) {
    return { summary: '上一轮还在收尾，这条没发出去', detail: text, code: 'BUSY' }
  }
  // 认不出来的不编原因：只说"这一轮没成"，原文进 tooltip。
  return { summary: '这一轮没跑成', detail: text }
}
