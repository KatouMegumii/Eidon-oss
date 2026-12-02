/**
 * 菜单项名字匹配（照 DSH `rankByName` 的口径，用户 2026-10-21 要求搜索交互跟 DSH 拉齐）。
 *
 * 输入卡里两个带搜索的菜单共用这一份：模型选择器的模型列表、项目选择器的项目列表。
 *
 * 大小写无关的**不连续子序列**：`q3` 能命中 `qwen3.7-max`。
 * 排序键越小越靠前：前缀命中 0；其余按首个命中位置与跳过的字符数微调。
 * 未命中返回 null，空查询返回 0（全部命中，保持原有顺序）。
 */
export function matchNameRank(name: string, query: string): number | null {
  const text = name.toLowerCase()
  const q = query.trim().toLowerCase()
  if (q === '') return 0
  let from = 0
  let first = -1
  let gaps = 0
  for (const ch of q) {
    const at = text.indexOf(ch, from)
    if (at === -1) return null
    if (first === -1) first = at
    else gaps += at - from
    from = at + 1
  }
  return (text.startsWith(q) ? 0 : 1) + first * 0.01 + gaps * 0.001
}

/**
 * 菜单多长才给搜索框：**超过 4 项**（照 DSH 的 `choices.length > 4`）。
 *
 * 模型与项目共用同一个阈值 —— 用户 2026-10-21："仿照模型，再给项目那里也加一个搜索框吧，
 * 出现的逻辑、样式都可以拉齐"。
 */
export const MENU_SEARCH_THRESHOLD = 4
