/**
 * `@` 引用（P1 · 上下文工程第二刀，2026-11-13）。
 *
 * 输入卡里 `@订单数据` 是**显式**的指向：用户挑的是工作区里真实存在的那一条，
 * 所以 id 在挑选那一刻就确定了，模型不必再从名字去猜、也不必反问"是哪个数据集"。
 *
 * 引用挂在**那一条用户消息**上（`eidonRefs`，与 `eidonTtftMs` / `eidonToolStarts`
 * 同一套做法：pi 的 transcript 原样存 JSON，多一个字段不会丢），所以：
 * - 只有这一轮的请求看得到它（下一轮没引用就不再注入）；
 * - 重开这段对话，气泡上的引用标签还在；
 * - 编辑重发时能把它放回输入卡。
 *
 * 纯函数：格式化与解析都不碰 store / DOM，测试不需要 router。
 */
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { ImageContent } from '@earendil-works/pi-ai'

/** 一条显式引用。`versionId` 只在挑的时候能确定（当前数据集取用户正在看的那一版）。 */
export type AgentRef =
  | { kind: 'dataset'; id: string; name: string; versionId?: string | null }
  | { kind: 'page'; id: string; name: string; projectId?: string | null }

/** 挂在用户消息上的字段名（随会话 JSON 落库）。 */
export const REFS_FIELD = 'eidonRefs'

/** 一次最多带多少条引用：再多就不是"这一句在说哪几个对象"了。 */
export const MAX_REFS = 8

const isRef = (value: unknown): value is AgentRef => {
  if (typeof value !== 'object' || value === null) return false
  const ref = value as Record<string, unknown>
  if (typeof ref['id'] !== 'string' || typeof ref['name'] !== 'string') return false
  if (ref['kind'] === 'dataset') {
    return (
      ref['versionId'] === undefined ||
      ref['versionId'] === null ||
      typeof ref['versionId'] === 'string'
    )
  }
  if (ref['kind'] === 'page') {
    return (
      ref['projectId'] === undefined ||
      ref['projectId'] === null ||
      typeof ref['projectId'] === 'string'
    )
  }
  return false
}

/** 从一条消息上读引用；老数据 / 坏数据都当没有，不猜。 */
export function messageRefs(message: AgentMessage): AgentRef[] {
  const value = (message as AgentMessage & { [REFS_FIELD]?: unknown })[REFS_FIELD]
  if (!Array.isArray(value)) return []
  return value.filter(isRef).slice(0, MAX_REFS)
}

/**
 * 这一轮（最新一条用户消息）的引用。
 *
 * 只认最后一条 user 消息：引用是"这句话在说谁"，不是一段会话的长期设定 —— 上一轮
 * @ 了数据集 A，这一轮没 @，就不该继续把它当成"用户指的就是 A"。
 */
export function lastUserRefs(messages: readonly AgentMessage[]): AgentRef[] {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'user') return messageRefs(messages[i])
  }
  return []
}

/** 同一个对象只留一条（按 kind + id 去重，先出现的顺序为准）。 */
export function dedupeRefs(refs: readonly AgentRef[]): AgentRef[] {
  const seen = new Set<string>()
  const out: AgentRef[] = []
  for (const ref of refs) {
    const key = `${ref.kind}:${ref.id}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(ref)
  }
  return out
}

/** 气泡 / 输入卡上的标签：`@名字`。 */
export const refLabel = (ref: AgentRef): string => `@${ref.name}`

/**
 * 引用那一块提示词。
 *
 * 只在真有引用时返回；没有就返回 `null`（不花 token 说"这一轮没有引用"）。
 */
export function formatRefs(refs: readonly AgentRef[]): string | null {
  const list = dedupeRefs(refs)
  if (list.length === 0) return null

  const lines = ['- 用户这一轮 @ 引用的对象（正文里的「@名字」指的就是它们，id 不用再问）：']
  for (const ref of list) {
    if (ref.kind === 'dataset') {
      lines.push(
        `  - 数据集「${ref.name}」 dataset_id=${ref.id}` +
          (ref.versionId ? `（用户看的是版本 ${ref.versionId}）` : ''),
      )
    } else {
      lines.push(
        `  - 页面「${ref.name}」 page_id=${ref.id}` +
          (ref.projectId ? `（项目 ${ref.projectId}）` : ''),
      )
    }
  }
  return lines.join('\n')
}

/**
 * 发出去那一刻的引用：数据集跟着"用户正在看的那一版"走。
 *
 * 用户可能在详情页切到了历史版本，而挑引用时记的是列表里的 latest —— 到发送这一刻
 * 以焦点版本为准，否则模型拿到的版本和屏幕上不是同一个。
 */
export function refsForSend(
  refs: readonly AgentRef[],
  focused: { datasetId: string; versionId: string } | null,
): AgentRef[] {
  return dedupeRefs(refs).map((ref) =>
    ref.kind === 'dataset' && focused?.datasetId === ref.id
      ? { ...ref, versionId: focused.versionId }
      : ref,
  )
}

/**
 * 带引用的用户消息。
 *
 * 只在真有引用时才把 `eidonRefs` 挂上去；没有引用仍走 `prompt(text, images)` 那条老路
 * （形状与历史消息完全一致）。`content` 的拼法与 pi 自己的一致：文字块在前、图片在后。
 */
export function userMessage(
  content: string,
  images: readonly ImageContent[],
  refs: readonly AgentRef[],
): AgentMessage {
  return {
    role: 'user',
    content: images.length > 0 ? [{ type: 'text', text: content }, ...images] : content,
    timestamp: Date.now(),
    ...(refs.length > 0 ? { [REFS_FIELD]: dedupeRefs(refs) } : {}),
  } as AgentMessage
}
