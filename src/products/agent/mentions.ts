/**
 * 输入卡里的 `@` 提及（P1 · 上下文工程，2026-11-13）。
 *
 * 这一层只管**文本**:`@` 在哪、查询词是什么、把选中的那一条换成什么。
 * 数据从哪来（哪个 hook / 哪份缓存）留在 `useMentions`，渲染留在 `MentionPicker`，
 * 于是"光标位置对不对"可以不用 DOM 地测。
 */
import type { AgentRef } from '../../lib/ai/refs'

/** 一个可被 `@` 的对象。 */
export interface MentionCandidate {
  kind: AgentRef['kind']
  id: string
  name: string
  /** 数据集：挑的时候能确定的那一版（当前正在看的优先）。 */
  versionId?: string | null
  /** 页面：所属项目。 */
  projectId?: string | null
}

/** 光标前那一段 `@查询词`。`start` 指 `@` 的下标（含）。 */
export interface MentionQuery {
  start: number
  /** 光标位置 —— 替换时用它，而不是"现在"的光标（中间可能又动过）。 */
  end: number
  query: string
}

/** 一次最多列几条：多到要滚的列表就不像"提一句"了。 */
export const MAX_MENTION_ITEMS = 8

/** 词字符（英文 / 数字 / 下划线）：`a@b` 是邮箱，不是提及。中文紧邻的 `@` 仍然算。 */
const isWordChar = (ch: string) => /[A-Za-z0-9_]/.test(ch)

/**
 * 光标处是否正在写一个 `@` 提及。
 *
 * 规则：从光标往回找最近的 `@`；它必须在行首或前面是空白（`a@b` 是邮箱，不是提及），
 * 且 `@` 与光标之间不能再有 `@`。返回 null 表示"没在写提及"，界面据此收起。
 */
export function mentionQueryAt(text: string, caret: number): MentionQuery | null {
  if (!Number.isFinite(caret)) return null
  const end = Math.max(0, Math.min(Math.trunc(caret), text.length))
  // 末尾是空白 = 这个提及已经写完了（`@订单数据 ` 后面接着写字，不该再弹菜单）。
  if (end > 0 && /\s/.test(text[end - 1])) return null
  const at = text.lastIndexOf('@', end - 1)
  if (at < 0 || at >= end) return null
  if (at > 0 && isWordChar(text[at - 1])) return null
  return { start: at, end, query: text.slice(at + 1, end) }
}

/**
 * 按查询词过滤（名字前缀优先，其次名字包含，最后 id 前缀）。
 *
 * 空查询 = 列前几条（刚敲下 `@` 时先给点东西挑，而不是一片空白）。
 * 顺序稳定：同分按名字，名字相同按 id，界面上不会跳来跳去。
 */
export function filterMentions(
  items: readonly MentionCandidate[],
  query: string,
  limit = MAX_MENTION_ITEMS,
): MentionCandidate[] {
  const q = query.trim().toLowerCase()
  const scored = items.flatMap((item) => {
    const name = item.name.toLowerCase()
    if (q === '') return [{ item, score: 0 }]
    if (name.startsWith(q)) return [{ item, score: 3 }]
    if (name.includes(q)) return [{ item, score: 2 }]
    if (item.id.toLowerCase().startsWith(q)) return [{ item, score: 1 }]
    return []
  })
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.item.name.localeCompare(b.item.name, 'zh') ||
      a.item.id.localeCompare(b.item.id),
  )
  return scored.slice(0, limit).map(({ item }) => item)
}

/** 选中之后：把 `@查询词` 换成 `@名字 `（补一个空格，接着写字不会粘住）。 */
export function applyMention(
  text: string,
  range: MentionQuery,
  item: MentionCandidate,
): { text: string; caret: number } {
  const insert = `@${item.name} `
  const next = text.slice(0, range.start) + insert + text.slice(range.end)
  return { text: next, caret: range.start + insert.length }
}
