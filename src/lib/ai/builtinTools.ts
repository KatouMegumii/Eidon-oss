/**
 * 内置工具的登记处（P7 · 拓展）。
 *
 * 单独一个模块，是为了让"登记"这件事只发生一次、且**没有循环依赖**：
 * `tools.ts` 定义工具、`workspaceTools.ts` 定义工作区工具，这里把它们放进注册表。
 * 谁要用工具就问注册表（`registeredTools()`），不再 import 某个数组。
 */
import { registerTools, registeredTools } from './toolRegistry'
import { builtinCanvasTools, builtinDataTools, type EidonTool } from './tools'
import { workspaceTools } from './workspaceTools'
import { dataTools } from './dataTools'
import { chartTools } from './chartTools'
import { datasetTools } from './datasetTools'
import { datasetEditTools } from './datasetEditTools'
import { datasetInspectTools } from './datasetInspectTools'
import { datasetModelTools } from './datasetModelTools'
import { importTools } from './importTools'
import { chartDataTools } from './chartDataTool'
import { pageSettingsTools } from './pageSettingsTools'
import { todoWriteTool } from './todo'
import { askUserQuestionTool } from './askTool'
import { memoryTools } from './memoryTools'
import { clearGoalTool, setGoalTool } from './goalTools'
import { withToolTimeout } from './toolTimeout'

/**
 * 登记内置工具。
 *
 * **不需要"只做一次"的标志**：注册表按名字做键，重复登记同一批工具本来就是幂等的
 * （后写的覆盖同名的，值一样）。之前有个 `done` 标志，反而让 `resetToolRegistry()`
 * 之后再也登记不进去 —— 测试要重置时就成了坑。
 */
export function registerBuiltinTools(): void {
  registerTools('data', [
    ...builtinDataTools,
    ...dataTools,
    ...datasetTools,
    ...datasetEditTools,
    ...datasetInspectTools,
    ...datasetModelTools,
    ...importTools,
  ])
  // 画布：组件（读 / 改）、图表（读 / 建 / 改）、整页设置。写入口都走编辑器桥，
  // 于是 AI 的改动跟人的改动落在同一条撤销栈上。
  registerTools('canvas', [
    ...builtinCanvasTools,
    ...chartTools,
    ...chartDataTools,
    ...pageSettingsTools,
  ])
  registerTools('workspace', workspaceTools)
  // 规划原语：清单与提问都不改用户的数据，所以 `permission: 'auto'`，
  // 只读档下也在 —— 只读档最需要"说不清就问"，而不是硬猜。
  registerTools('plan', [todoWriteTool, setGoalTool, clearGoalTool])
  registerTools('questions', [askUserQuestionTool])
  // 跨会话记忆：读（注入 / list）不改数据；写与删是 `ask`，只读档下不在手里。
  registerTools('memory', memoryTools)
}

/**
 * 助手带的全部工具（登记之后取）。
 *
 * 调用方用它，而不是 import 某个数组 —— 将来 MCP 工具登记进同一个注册表，
 * 这里不用改。
 */
export function agentTools(): EidonTool[] {
  registerBuiltinTools()
  // 出口处统一套超时：工具集是 store 在切档时直接写回 `agent.state.tools` 的，
  // 只有包在这一层，两条路径（首建 / 换档）拿到的才是同一份带边界的工具。
  return registeredTools().map((entry) => withToolTimeout(entry.tool))
}
