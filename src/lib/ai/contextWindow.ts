/**
 * 模型的上下文窗口（照 DSH 的 `contextWindow` 口径，用户 2026-10-20 选 A）。
 *
 * provider 的模型列表只给 id / name，但内建端点的模型名里**带着窗口**：
 *   `claude-deepseek-v4.1-flash[1M]` / `qwen3.7-max[200K]`
 * 所以从 `[...]` 后缀解析，别处再写死一个 200k —— 否则环显示的是"200k 预算的占用"，
 * 而模型实际是 1M，占用会被放大 5 倍。
 *
 * 解析口径：
 *   · 后缀大小写都认（`[1m]` / `[1M]`），允许空格（`[ 200 K ]`）；
 *   · 只认 K / M 两档，值夹在 [1K, 10M] —— 明显不合理的后缀当没有；
 *   · 没有后缀 / 解析失败 → `DEFAULT_CONTEXT_WINDOW`（Eidon 一直以来的兜底预算）。
 */
export const DEFAULT_CONTEXT_WINDOW = 200_000

/** 后缀解析的上下界：太小是笔误，太大不是上下文窗口。 */
const MIN_WINDOW = 1_000
const MAX_WINDOW = 10_000_000

/**
 * 这个模型实际按多大的上下文窗口预算。
 *
 * @param model 模型 id / name（可以带 `[1M]` 后缀）
 */
export function contextWindowForModel(model: string | null | undefined): number {
  if (!model) return DEFAULT_CONTEXT_WINDOW
  const match = /\[\s*(\d+(?:\.\d+)?)\s*([KkMm])\s*\]/.exec(model)
  if (!match) return DEFAULT_CONTEXT_WINDOW
  const unit = match[2].toLowerCase() === 'm' ? 1_000_000 : 1_000
  const value = Number(match[1]) * unit
  if (!Number.isFinite(value) || value < MIN_WINDOW || value > MAX_WINDOW) {
    return DEFAULT_CONTEXT_WINDOW
  }
  return Math.round(value)
}
