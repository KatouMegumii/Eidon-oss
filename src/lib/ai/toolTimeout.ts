/**
 * 单工具超时（P7 · 回路护栏，2026-11-12）。
 *
 * 之前一个工具挂住，整条回路的唯一出口是用户点停止 —— 用户不在电脑前时，
 * 那次请求就永远停在"正在执行"。这里给每一次工具执行加一条边：到点就不再等，
 * 把一次**说清原因的错误结果**交回模型（它可以改道）。
 *
 * 三条边界：
 * ① 不取消底层命令：Tauri 指令还在那边跑，我们只是不 await 了。真正的取消在
 *    各条命令自己的超时 / 取消里（`run_sql_analysis` 就有）。
 * ② `timeoutMs: null` 的工具不包（`ask_user_question` 自己按 2 分钟倒计时；
 *    再套一层 60 秒会把"等人回答"直接砍掉）。
 * ③ timer 一定清掉：不然工具很快返回的那些调用会留下一地定时器。
 */
import type { EidonTool } from './tools'

/** 默认给一次工具执行多久。够慢查询跑完，又不至于让人对着"正在执行"发呆。 */
export const DEFAULT_TOOL_TIMEOUT_MS = 60_000

/** 给一个工具套上超时。没有 `execute` 或明确不限时的，原样返回。 */
export function withToolTimeout<T extends EidonTool>(tool: T): EidonTool {
  const ms = tool.timeoutMs === undefined ? DEFAULT_TOOL_TIMEOUT_MS : tool.timeoutMs
  const execute = tool.execute
  if (ms === null || ms <= 0 || execute === undefined) return tool

  return {
    ...tool,
    execute: async (toolCallId, params) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const expired = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new Error(
              `${tool.label} 超过 ${Math.round(ms / 1000)} 秒没有返回，已放弃等待。` +
                '换个做法，或者说明它可能卡在哪儿；不要再原样调一次。',
            ),
          )
        }, ms)
      })

      try {
        return await Promise.race([execute(toolCallId, params), expired])
      } finally {
        if (timer !== undefined) clearTimeout(timer)
      }
    },
  }
}
