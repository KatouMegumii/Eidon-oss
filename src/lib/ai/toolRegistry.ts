/**
 * 工具注册表（P7 · 拓展）。
 *
 * 之前工具就是 `tools.ts` 末尾一个写死的数组。那样"加工具"= 改那个数组，
 * 而工具的来源正在变多：数据侧、画布侧、工作区侧，将来还有 MCP。
 * 注册表让每个模块**自己登记**自己的工具，汇总在一处，于是：
 *
 * - 界面上的"建议卡片"和模式过滤（`toolsForMode`）都问注册表，而不是问某个数组；
 * - 将来 MCP 工具接进来时，登记的是同一个入口，上层不用改。
 *
 * `group` 不只是分类标签：它也是"这个能力现在有没有"的判据 ——
 * 比如画布那组在没有编辑器时仍然登记着，但工具执行时会**如实失败**
 * （"当前没有打开的页面"），而不是被悄悄摘掉。能力的有无要能被看见。
 */
import type { EidonTool } from './tools'
import { toolRegistry } from './toolRegistryStore'

export type ToolGroup =
  | 'data'
  | 'canvas'
  | 'workspace'
  /** 规划：`todo_write`（清单是过程，不是数据）。 */
  | 'plan'
  /** 问用户：`ask_user_question`（挂住这一轮，等一个答案）。 */
  | 'questions'
  /** 跨会话记忆：`remember` / `forget_memory` / `list_memories`。 */
  | 'memory'

export interface RegisteredTool {
  tool: EidonTool
  group: ToolGroup
}

/**
 * 登记一批工具。同名**覆盖**（后登记的赢）—— 这样 MCP 可以顶掉内置实现，
 * 测试也能用同一个名字临时替换。
 */
export function registerTools(group: ToolGroup, tools: readonly EidonTool[]): void {
  for (const tool of tools) toolRegistry.set(tool.name, { tool, group })
}

/** 按登记顺序返回（`Map` 保序，所以顺序稳定）。 */
export function registeredTools(): RegisteredTool[] {
  return [...toolRegistry.values()]
}

export function findTool(name: string): EidonTool | undefined {
  return toolRegistry.get(name)?.tool
}
