import { describe, it, expect } from 'vitest'
import {
  buildSignatures,
  functionDialectFor,
  listFunctions,
  lookupFunction,
  resolveSignatureContext,
  SQL_KEYWORDS,
} from './sqlFunctions'

describe('sqlFunctions', () => {
  it('把 Eidon 引擎映射到函数方言', () => {
    expect(functionDialectFor('STARROCKS_HIVE')).toBe('hive')
    expect(functionDialectFor('HIVE')).toBe('hive')
    expect(functionDialectFor('SPARK3')).toBe('spark')
    expect(functionDialectFor('STARROCKS')).toBe('mysql')
    expect(functionDialectFor('STARROCKS_CLUSTER')).toBe('mysql')
    expect(functionDialectFor('TRINO')).toBe('trino')
    expect(functionDialectFor('CLICKHOUSE')).toBe('clickhouse')
    expect(functionDialectFor('UNKNOWN')).toBeNull()
  })

  it('按函数名（大小写不敏感）查目录', () => {
    expect(lookupFunction('hive', 'get_json_object')).not.toBeNull()
    expect(lookupFunction('hive', 'GET_JSON_OBJECT')).not.toBeNull()
    expect(lookupFunction('hive', 'date_trunc')).not.toBeNull()
    expect(lookupFunction('trino', 'approx_distinct')).not.toBeNull()
    expect(lookupFunction('hive', 'no_such_fn')).toBeNull()
  })

  it('从光标前文本解析出函数名与当前参数', () => {
    expect(resolveSignatureContext('substring(o.dep_date, 1')).toEqual({
      name: 'substring',
      activeParam: 1,
    })
    expect(resolveSignatureContext('get_json_object(order_detail_new, ')).toEqual({
      name: 'get_json_object',
      activeParam: 1,
    })
    expect(resolveSignatureContext('sum(')).toEqual({ name: 'sum', activeParam: 0 })
    expect(resolveSignatureContext('sum(sum(o.suc_income')).toEqual({ name: 'sum', activeParam: 0 })
    expect(resolveSignatureContext('count(distinct x')).toEqual({ name: 'count', activeParam: 0 })
    expect(resolveSignatureContext('mydb.myfunc(a')).toEqual({ name: 'myfunc', activeParam: 0 })
  })

  it('光标在未闭合字符串里时不提示', () => {
    expect(resolveSignatureContext("get_json_object(a, 'foo")).toBeNull()
  })

  it('生成 Monaco 签名 label 与参数偏移', () => {
    const info = lookupFunction('hive', 'substring')!
    const built = buildSignatures(info, 'substring')
    expect(built).toHaveLength(1)
    expect(built[0].label.startsWith('substring(')).toBe(true)
    expect(built[0].label).toContain('[len: INT]') // 可选参数带中括号
    expect(built[0].paramRanges).toHaveLength(3)
  })

  it('列出方言下全部函数 + 关键字表非空', () => {
    const names = listFunctions('hive').map(([n]) => n)
    expect(names).toContain('get_json_object')
    expect(names).toContain('date_trunc')
    expect(names).toContain('substring')
    expect(SQL_KEYWORDS.some((k) => k.label === 'SELECT')).toBe(true)
    expect(SQL_KEYWORDS.some((k) => k.label === 'LEFT JOIN')).toBe(true)
  })
})
