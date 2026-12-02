import { invoke } from './invoke'
import type { AnalysisRun, QueryPlan } from './queryPlan'

/**
 * 图表组件取数的 IPC 适配层（2026-11-18）。
 *
 * 单独一个文件是仓库的硬规矩：**业务代码不拼 Tauri 命令名**
 * （见 `src/ipcBoundary.test.ts`，参照 `clipboardApi`）。
 *
 * 提交的是一份 `QueryPlan`，不是 SQL：列名由后端对着版本的 schema 校验，
 * SQL 由 `query_sql::build_sql` 拼、`query_exec` 跑（只读 / 超时 / 行数上限全沿用）。
 * 计划校验失败**不是异常**：返回 `issues` 让界面逐项标红。
 */
export const chartApi = {
  run: (plan: QueryPlan) => invoke<AnalysisRun>('run_chart_query', { plan }),
}
