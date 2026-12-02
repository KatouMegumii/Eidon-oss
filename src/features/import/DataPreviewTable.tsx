import { cellText } from '../../lib/displayFormat'

/**
 * 配置页那张**数据预览表**（查询导入 / 复合数据集几个配置页共用同一组 CSS：
 * `import.css` 里 `.query-import__table` / `.cwork__preview-table`
 * 挂的是同一组规则——斑马纹、发丝线、28px 吸附表头、值原样左对齐）。
 *
 * 样式早已统一，但**渲染代码原来是两份**（查询导入与复合向导各写一个 `PreviewTable`），
 * 于是三处行为悄悄不一样：一个砍到 100 行、另一个全渲染；一个空数据写「无数据」、另一个空表。
 * 现在收成一份，差异用 props 显式表达（`maxRows` / `emptyText` / 类名），
 * **调用点各自的现状一个没改**（观感零变化，这一点是刻意的）。
 *
 * 插件的报表预览表**不用这个**：它还要画分组导出的**多层表头**
 * 与超限提示，是另一件事。
 *
 * 只做文本化：`null`/`undefined` 留空（`cellText` 的约定），不套字段自己的显示格式——
 * 配置页看的是"形状对不对"，第 2 步（预览与字段）那张表才负责按字段格式渲染。
 */
export function DataPreviewTable({
  columns,
  rows,
  /** 最多渲染多少行（不传 = 全渲染，交给上游的"前 N 行"控制）。 */
  maxRows,
  /** 没有数据时显示什么；不传就渲染一张空表（保持某些调用点的原样）。 */
  emptyText,
  /** 外层容器类名（各页保留自己的，CSS 里那三组选择器指向同一组规则）。 */
  wrapClassName,
  /** 表格类名（同上）。 */
  tableClassName,
}: {
  columns: string[]
  rows: unknown[][]
  maxRows?: number
  emptyText?: string
  wrapClassName: string
  tableClassName: string
}) {
  const visible = maxRows === undefined ? rows : rows.slice(0, maxRows)
  if (visible.length === 0 && emptyText !== undefined) {
    return <p className="empty-hint">{emptyText}</p>
  }
  return (
    <div className={wrapClassName}>
      <table className={tableClassName}>
        <thead>
          <tr>
            {columns.map((name) => (
              <th key={name}>{name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {visible.map((row, i) => (
            <tr key={i}>
              {row.map((value, j) => (
                <td key={j}>{value == null ? '' : cellText(value)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
