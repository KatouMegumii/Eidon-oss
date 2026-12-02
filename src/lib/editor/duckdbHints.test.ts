import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
import { DUCKDB_FUNCTIONS, DUCKDB_KEYWORDS } from './duckdbHints'

/**
 * 本地 SQL 面（现在只剩复合数据集）的方言与补全约束。
 *
 * 分析那一面（`components/analysis/AnalysisSqlView.tsx`）随分析功能整体停用删掉了。
 *
 * 用户明确要求：**远端 SQL 工作台的 Monaco 编辑器与它的方言目录一行都不动**（那一面在插件里，
 * 它自己的约束在插件的测试里）。
 * 这类"别动到另一边"的约束靠组件测试看不见（两边都能渲染），所以直接对源码断言：
 * 谁是本地 DuckDB 面、谁必须保持原样，一目了然。
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8')

const LOCAL_FACES = ['src/features/modeling/CompositeDatasetWizard.tsx']

describe('DuckDB 补全素材', () => {
  it('有内容，且签名与函数名一致（补全插进去的要是能跑的写法）', () => {
    expect(DUCKDB_FUNCTIONS.length).toBeGreaterThan(30)
    expect(DUCKDB_KEYWORDS.length).toBeGreaterThan(3)
    for (const fn of DUCKDB_FUNCTIONS) {
      expect(fn.signature.startsWith(`${fn.name}(`), `${fn.name} 的签名对不上`).toBe(true)
    }
    for (const kw of DUCKDB_KEYWORDS) {
      expect(kw.insertText.trim().length).toBeGreaterThan(0)
    }
  })

  it('不提示读文件/网络的函数（只读守卫会拒绝，提示里就不该出现）', () => {
    const banned = ['read_parquet', 'read_csv', 'read_json', 'glob', 'httpfs', 'attach', 'copy']
    for (const fn of DUCKDB_FUNCTIONS) {
      expect(banned, `${fn.name} 不该出现在补全里`).not.toContain(fn.name.toLowerCase())
    }
  })
})

describe('方言与补全只加在本地 SQL 面', () => {
  it('复合数据集（含定义编辑器）声明 DuckDB 并给出可引用的表/列', () => {
    for (const face of LOCAL_FACES) {
      const src = read(face)
      expect(src, `${face} 没声明 DuckDB 方言`).toContain('dialect="duckdb"')
      expect(src, `${face} 没给补全用的表/列`).toContain('tables=')
    }
  })

  it('远端方言目录没有被 DuckDB 混进来（sqlFunctions 不认识 duckdbHints）', () => {
    const remote = read('src/lib/editor/sqlFunctions.ts')
    expect(remote).not.toContain('duckdbHints')
    expect(remote).not.toContain('DUCKDB_FUNCTIONS')
    // 远端方言枚举保持原样。
    expect(remote).toContain(
      "export type FunctionDialect = 'hive' | 'spark' | 'mysql' | 'trino' | 'clickhouse'",
    )
  })
})
