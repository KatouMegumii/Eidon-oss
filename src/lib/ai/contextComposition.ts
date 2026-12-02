/**
 * 上下文里「系统提示词 / 工具定义 / 对话消息」各占多少（照 DSH 的 `contextBreakdown`）。
 *
 * DSH 自己也把这块标成 **heuristic** —— provider 只回一个 prompt token 总数，
 * 没有分项。所以这里的做法是：
 *   ① 拿**真实请求体**（`onPayload` 的 payload：system / tools / messages）按文本估比例；
 *   ② 绝对总数仍用 provider 报的 prompt token（见 `sessionStats.deriveContextBreakdown`），
 *      估算只负责"三块之间的比例"。
 *
 * 估算规则（粗略但稳定）：
 *   · CJK / 日文 / 韩文字符按 1 token 算；
 *   · 其余字符按 4 字符 1 token 算（向上取整）；
 *   · **图片不按 base64 文本算** —— 一张图给一个固定估值（provider 的图片计价本来也不同）。
 *
 * 它只服务于展示；不参与压缩 / 预算等任何决策。
 */

/** 一张图按多少 token 估（Anthropic 的图片大约 1.15k–1.6k；取上限，宁可高估）。 */
const IMAGE_TOKENS = 1_600

/** 结构遍历的深度上限：payload 是 JSON，正常不会很深，防一手循环引用/异常结构。 */
const MAX_DEPTH = 24

/** 这些字符集按 1 字符 ≈ 1 token 估。 */
const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/

export interface ContextComposition {
  systemTokens: number
  toolsTokens: number
  messageTokens: number
}

/** 落库 / 跨 IPC 的形状（Rust 侧字段是 snake_case）。 */
export interface ContextCompositionDto {
  system_tokens: number
  tools_tokens: number
  message_tokens: number
}

/** 前端形状 → 落库形状。 */
export function toContextCompositionDto(
  composition: ContextComposition | null,
): ContextCompositionDto | null {
  if (!composition) return null
  return {
    system_tokens: composition.systemTokens,
    tools_tokens: composition.toolsTokens,
    message_tokens: composition.messageTokens,
  }
}

/** 落库形状 → 前端形状；坏数据（缺字段 / 非数字）当没有。 */
export function fromContextCompositionDto(
  dto: ContextCompositionDto | null | undefined,
): ContextComposition | null {
  if (!dto) return null
  const fields = [dto.system_tokens, dto.tools_tokens, dto.message_tokens]
  if (!fields.every((value) => typeof value === 'number' && Number.isFinite(value))) return null
  return {
    systemTokens: dto.system_tokens,
    toolsTokens: dto.tools_tokens,
    messageTokens: dto.message_tokens,
  }
}

/** 一段文本的粗略 token 数。 */
export function estimateTokens(text: string): number {
  if (text.length === 0) return 0
  let cjk = 0
  let other = 0
  for (const ch of text) {
    if (CJK.test(ch)) cjk += 1
    else other += 1
  }
  return cjk + Math.ceil(other / 4)
}

/**
 * 任意 JSON 值的 token 估算。
 *
 * 图片块（`{ type: 'image', source: { data: '<base64>' } }`）整块只算 `IMAGE_TOKENS`，
 * 绝不把 base64 当文本 —— 否则一张图就能把「对话消息」估成几十万。
 */
export function estimateValueTokens(value: unknown, depth = 0): number {
  if (value === null || value === undefined) return 0
  if (depth > MAX_DEPTH) return 0
  if (typeof value === 'string') return estimateTokens(value)
  if (typeof value === 'number' || typeof value === 'boolean') return 1
  if (Array.isArray(value)) {
    return value.reduce<number>((sum, entry) => sum + estimateValueTokens(entry, depth + 1), 0)
  }
  if (typeof value !== 'object') return 0

  const record = value as Record<string, unknown>
  if (record.type === 'image') return IMAGE_TOKENS

  let total = 0
  for (const [key, entry] of Object.entries(record)) {
    // 键名本身也要发出去（工具 schema 的 property 名就靠它），按文本估。
    total += estimateTokens(key) + estimateValueTokens(entry, depth + 1)
  }
  return total
}

/**
 * 从一次真实请求的 payload 里折出三块构成。
 *
 * Anthropic 请求的形状：`system`（字符串或文本块数组）、`tools`（定义数组）、
 * `messages`（对话数组）。任何一块估不出来就返回 0；三块都是 0 → `null`。
 */
export function estimateRequestComposition(payload: unknown): ContextComposition | null {
  if (!payload || typeof payload !== 'object') return null
  const record = payload as Record<string, unknown>
  const composition: ContextComposition = {
    systemTokens: estimateValueTokens(record.system),
    toolsTokens: estimateValueTokens(record.tools),
    messageTokens: estimateValueTokens(record.messages),
  }
  const total = composition.systemTokens + composition.toolsTokens + composition.messageTokens
  return total > 0 ? composition : null
}
