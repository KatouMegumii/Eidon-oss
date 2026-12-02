import { describe, it, expect } from 'vitest'
import { checkSql, dialectFor } from './sqlDiagnostics'

describe('sqlDiagnostics', () => {
  it('把 Eidon 引擎映射到最近似的解析器方言', () => {
    expect(dialectFor('STARROCKS')).toBe('mysql')
    expect(dialectFor('STARROCKS_CLUSTER')).toBe('mysql')
    expect(dialectFor('STARROCKS_HIVE')).toBe('hive')
    expect(dialectFor('SPARK3')).toBe('hive')
    expect(dialectFor('HIVE')).toBe('hive')
    expect(dialectFor('TRINO')).toBe('bigquery')
    expect(dialectFor('CLICKHOUSE')).toBe('hive')
    expect(dialectFor('UNKNOWN')).toBeNull()
  })

  it('合法 SQL 返回空诊断', () => {
    expect(checkSql('SELECT a, COUNT(*) FROM t GROUP BY a', 'HIVE')).toEqual([])
    expect(checkSql('WITH a AS (SELECT 1 AS x) SELECT x FROM a', 'SPARK3')).toEqual([])
  })

  it('语法错误返回带 1-based 行列的诊断', () => {
    const diags = checkSql('SELECT FROM WHERE', 'STARROCKS')
    expect(diags).toHaveLength(1)
    expect(diags[0].line).toBe(1)
    expect(diags[0].column).toBe(13)
    expect(diags[0].message.length).toBeGreaterThan(0)
  })

  it('空内容 / 未知引擎不产生诊断', () => {
    expect(checkSql('', 'HIVE')).toEqual([])
    expect(checkSql('   \n  ', 'HIVE')).toEqual([])
    expect(checkSql('SELECT FROM WHERE', 'UNKNOWN')).toEqual([])
  })
})
