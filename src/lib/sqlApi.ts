import { invoke } from './invoke'
import type { AnalysisRun } from './queryPlan'

/**
 * 本地只读 SQL 的 API。
 *
 * 现在就一个方法：**跑一段只读 SQL**（复合数据集的 SQL 模式预览在用）。
 * 原来这里还有"可视化配置 ↔ SQL 同源"那一套（`compile` / `project` / `save` / `update`）——
 * 那是分析编辑器（P5.5 的 SQL 作者面）在用的，2026-09-22 分析功能整体停用后一起删了；
 * 后端对应的命令暂时留着（等新设计定了再处理）。
 *
 * 安全边界由后端负责：单条只读语句白名单、表名只能是声明引用的版本（注册成视图）、
 * 复用超时与行数上限。前端不拼任何 SQL 片段，只提交文本与引用版本。
 */
export const sqlApi = {
  /**
   * 跑一段只读 SQL。校验失败不是错误：返回 `{ data: null, issues: [...] }`；
   * 真正的执行失败（超时、版本不存在）才抛 `AppInvokeError`。
   */
  run: (
    sourceVersionIds: string[],
    sql: string,
    limit?: number | null,
    /**
     * SQL 里引用的表名（与 `sourceVersionIds` 按下标对齐）。
     *
     * **必须和写这段 SQL 的界面用同一份别名**：不给就是默认的 `v1`、`v2`…；给了别名却
     * 不带过来，用户按别名写的 SQL 就会报「表不存在，Did you mean "v1"?」（踩过）。
     */
    sourceAliases?: string[],
  ): Promise<AnalysisRun> =>
    invoke<AnalysisRun>('run_sql_analysis', {
      source_version_ids: sourceVersionIds,
      sql,
      limit: limit ?? null,
      source_aliases: sourceAliases && sourceAliases.length > 0 ? sourceAliases : null,
    }),
}
