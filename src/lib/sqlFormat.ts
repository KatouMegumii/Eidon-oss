import { format } from 'sql-formatter'

/**
 * 把一段 SQL（或一段**表达式**）排版一下，给"只读看/复制"的窗口用。
 *
 * 为什么单独一个函数：那个窗口显示的是**生成结果**，一行长 SQL 在 640px 的框里只能看到前半句；
 * 排一下版（`SUM(...) OVER (` 换行、`CASE WHEN` 换行）就能一眼看全。
 * 用的是本地 SQL 面的方言（duckdb）与大写关键字，与编辑器里那枚「格式化」按钮同一套设置。
 *
 * **排不了就原样返回**：格式化是锦上添花，绝不能因为它把内容弄丢或者让窗口空掉
 * （`sql-formatter` 对没写完的半截 SQL 会抛错，那时显示原文最诚实）。
 */
export function formatSqlText(sql: string): string {
  try {
    return format(sql, { language: 'duckdb', keywordCase: 'upper' })
  } catch {
    return sql
  }
}
