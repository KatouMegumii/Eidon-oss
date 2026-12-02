import { Parser } from 'node-sql-parser'

/**
 * 方言级 SQL 诊断：用 node-sql-parser（离线、纯 JS）按 Eidon 引擎映射到最近似的
 * SQL 方言做语法解析，解析失败时返回带行列的错误（供 Monaco setModelMarkers 显示）。
 * 仅做「语法」诊断；表/列/函数的「语义」诊断依赖 schema，另行处理。
 */

export interface SqlDiagnostic {
  /** 1-based 起始行 */
  line: number
  /** 1-based 起始列 */
  column: number
  endLine: number
  endColumn: number
  message: string
}

/**
 * Eidon 引擎 → node-sql-parser 方言映射。
 * - StarRocks/StarRocks Cluster ≈ MySQL；StarRocks Hive / Spark3 / Hive ≈ Hive。
 * - Trino ≈ BigQuery（最接近 ANSI；Trino 特有语法如 CAST AS VARCHAR / UNNEST 会误报）。
 * - ClickHouse 没有对应解析器，暂映射 Hive（count()/FINAL/ARRAY JOIN 可过，
 *   FORMAT / LIMIT BY / WITH FILL 等 ClickHouse 特有语法会误报）。
 */
const ENGINE_DIALECT: Record<string, string> = {
  STARROCKS_HIVE: 'hive',
  SPARK3: 'hive',
  STARROCKS: 'mysql',
  STARROCKS_CLUSTER: 'mysql',
  HIVE: 'hive',
  TRINO: 'bigquery',
  CLICKHOUSE: 'hive',
}

let parser: Parser | null = null
function getParser(): Parser {
  if (!parser) parser = new Parser()
  return parser
}

const MAX_MESSAGE = 200

export function dialectFor(engine: string): string | null {
  return ENGINE_DIALECT[engine] ?? null
}

export function checkSql(code: string, engine: string): SqlDiagnostic[] {
  const dialect = dialectFor(engine)
  if (!dialect || !code.trim()) return []
  try {
    getParser().astify(code, { database: dialect })
    return []
  } catch (err) {
    const loc = (
      err as {
        location?: {
          start?: { line: number; column: number }
          end?: { line: number; column: number }
        }
      }
    ).location
    const msg = err instanceof Error ? err.message : String(err)
    const message = msg.length > MAX_MESSAGE ? `${msg.slice(0, MAX_MESSAGE)}…` : msg
    if (loc?.start) {
      return [
        {
          line: loc.start.line,
          column: loc.start.column,
          endLine: loc.end?.line ?? loc.start.line,
          endColumn: loc.end?.column ?? loc.start.column + 1,
          message,
        },
      ]
    }
    // 没有位置信息时，退回到首行首列提示。
    return [{ line: 1, column: 1, endLine: 1, endColumn: 2, message }]
  }
}
