/**
 * Agent 的**自主档位**（P7 · 用户 2026-10-19 拍板）。
 *
 * 历史：曾经是「分析 / 搭建 / 先出方案」三选一。用户看完提出更好的口径 ——
 * 那不是三个模式，而是**一条轴**：能不能动手 × 动手前问不问。三档正好对应
 * Cursor 的 Ask / Manual / Agent，也对应 Codex 的 approval policy：
 *
 *   只读   —— 写工具**根本不在**模型手里（不可能误改，也不会有确认卡）
 *   计划   —— 与只读同一份工具集，但这一轮的产物是**方案**（2026-11-13 补：
 *              `+` 菜单里那项「计划」；出完方案给一颗「按方案执行」，切到需批准再落地）
 *   需批准 —— 写工具在手里，但每次落地前都要用户点一下（确认卡）
 *   完全权限 —— 写工具在手里，直接落地，不再打断
 *
 * 为什么比原来好：
 * ① 一条轴，用户只需要想"这次要不要它自己动"；
 * ② 每一档都落在**已有**机器上（工具过滤 / `beforeToolCall` 的确认通道），没有新概念；
 * ③ "先出方案"被「需批准」吸收了 —— 逐次批准本身就是"先说清要干什么、你点头才做"，
 *    而且给出的是**具体改动**（不是一段方案散文）。原来那个模式的裂缝（提示词说
 *    "用户确认后切到搭建模式"，但模型自己切不了）随之消失。
 */
import type { EidonTool } from './tools'

export type AgentMode = 'readonly' | 'plan' | 'approve' | 'auto'

export const AGENT_MODES: AgentMode[] = ['readonly', 'plan', 'approve', 'auto']

export const MODE_LABEL: Record<AgentMode, string> = {
  readonly: '只读',
  plan: '计划',
  approve: '需批准',
  auto: '完全权限',
}

/**
 * 只有「只读」会摘掉会改东西的工具。
 *
 * 关键设计不变：**档位决定"给不给写工具"，而不是只在提示词里写一句"请只读"**。
 * 提示词是请求，工具集是能力 —— 只读档下模型**手里根本没有** `apply_canvas_patch`。
 */
export function toolsForMode(mode: AgentMode, all: readonly EidonTool[]): EidonTool[] {
  // 只读与计划**都拿不到写工具**：计划档的产物是方案，不是改动。
  if (mode === 'readonly' || mode === 'plan') {
    return all.filter((tool) => tool.permission === 'auto')
  }
  return [...all]
}

const MODE_INSTRUCTION: Record<AgentMode, string> = {
  plan: [
    '当前是**计划**档：只读，你手里没有任何会改东西的工具，这一轮不要动手。',
    '把方案讲清楚：要改哪里、怎么改、会碰到什么（锁定的组件 / 正在看的版本 / 数据口径）。',
    '需要多步时用 todo_write 把步骤列出来，让用户能直接照着点头。',
    '最后用一句话问要不要按这个方案执行；用户点头后会切到「需批准」再落地。',
  ].join('\n'),
  readonly: [
    '当前是**只读**档：不要试图修改页面或数据 —— 你手里也没有会改东西的工具。',
    '给结论时说明依据：用了哪个数据集/哪个版本。数据不足就直说，不要猜。',
  ].join('\n'),
  approve: [
    '当前是**需批准**档：你可能拿到会改东西的工具，但每次落地前都会先请用户确认。',
    '每次改动前用一句话说清要做什么；被拒绝就换个做法，不要重试同一件事。',
  ].join('\n'),
  auto: [
    '当前是**完全权限**档：你的改动会直接生效，不再有确认步骤。',
    '所以更要先说清要做什么，改完再用一句话说明改了哪些地方 —— 用户没有别的机会拦住它。',
  ].join('\n'),
}

/** 追加进 system 提示的那一段（跟"当前界面"同一处注入）。 */
export function modeInstruction(mode: AgentMode): string {
  return MODE_INSTRUCTION[mode]
}
