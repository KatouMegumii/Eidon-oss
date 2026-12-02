import { refsInExpression } from './fragmentSources'
import type { Fragment, VisualSource } from './joinBuilder'
import { NO_ORIGIN } from './fragmentSources'

/**
 * 「输出字段」那一列的**纯计算**（从向导里搬出来的）。
 *
 * 搬出来的原因：这两段（自定义字段表 + 右列要展示的行）原来在
 * `model/CompositeDatasetWizard.tsx` 里，跟 12 个 useState / 11 个 effect 混在一个 2200 行的函数体里，
 * 想验证"换了模式/选了某张表之后右列该显示什么"只能整屏渲染一遍。它们是**纯函数**：
 * 输入是预览列、定义里的产物列、来源解析结果，输出是一张表——搬出来就能直接单测。
 *
 * 其中那些"为什么这么算"的判断（两条路都按实际跑过的 SQL；来源三种取值；选了一张卡怎么过滤）
 * 一并搬过来，注释跟着走，避免同一个决定在两个文件里各说一半。
 */

/** 一个自定义字段（「新建字段」片段产出的）：引用了哪些来源列 + 它的表达式。 */
export interface CustomFieldInfo {
  refs: string[]
  expression: string
}

/** 「新建字段」片段 → 自定义字段表（名字 = 片段名）。
 *
 * 名字空、表达式空、或者不是 `derive` 类的片段都不算——它们不会产出列。
 */
export function customFieldsOf(
  fragments: readonly Fragment[],
  visualSources: readonly VisualSource[],
): Map<string, CustomFieldInfo> {
  const out = new Map<string, CustomFieldInfo>()
  for (const fragment of fragments) {
    if (fragment.kind !== 'derive') continue
    const name = fragment.name.trim()
    if (name === '' || fragment.expression.trim() === '') continue
    out.set(name, {
      refs: refsInExpression(fragment.expression, [...visualSources]),
      expression: `= ${fragment.expression}`,
    })
  }
  return out
}

/** 右列一行（与 `CompositeOutputFieldsPanel` 的 `OutputFieldRow` 结构一致）。 */
export interface CompositeOutputRow {
  source: string
  name: string
  origin: string
  originTitle?: string
  dtype?: string
  sample?: string
}

export interface OutputRowsInput {
  mode: 'visual' | 'sql'
  /** 只看哪一张表（`null` = 不过滤）。已解析成**别名**（调用方负责把选中的来源换成别名）。 */
  alias: string | null
  previewColumns: ReadonlyArray<{ name: string; dtype?: string }>
  /** 可视化这一支：产物列（`buildSql` 的 `columns`：名字 + 来源别名 + 原列名）。 */
  builtColumns: ReadonlyArray<{ name: string; alias: string; column: string }>
  /** SQL 这一支：定义里的输出字段。 */
  outputFields: ReadonlyArray<{ source: string; name: string }>
  resolvedOrigins: Record<string, { alias: string; column: string } | undefined>
  samples: Record<string, string | undefined>
  customFields: Map<string, CustomFieldInfo>
}

/**
 * 右侧「输出字段」列要展示的行（**只读**：勾选与改名都在卡片的字段列表上）。
 *
 * **两条路都按"实际跑过的那段 SQL"来**（用户："根据实际跑的 sql 再来预览字段吧，之前不就是
 * 这样的吗"）：列取自**上一次预览的结果**，所以没跑过 / 改了定义之后它就是空的（那一格回到
 * 「待运行预览」）——那正是实情：要看的这几列，是那段 SQL 真的产出什么。
 * 曾经在可视化这一支改成读定义（`build.columns`，勾一下就"当场"变），但那样这一列会比
 * 实际跑出来的东西**先一步**显示（用户："怎么输出字段又显示在了实际跑 sql 之前"），
 * 而且与提交出去的那份产物清单（也是按预览列算的）对不上。
 *
 * 「来源」三种取值：普通列写来源表名（完整 `别名.列` 在悬浮说明上）、派生列写 `自定义字段`
 * （悬浮说明给表达式）、说不清来源的计算列写 `—`。选了一张卡（`只看「X」`）时按来源过滤：
 * 自定义字段看它**引用了哪张表**——引用到哪张就跟着哪张出现。
 */
export function outputFieldRows({
  mode,
  alias,
  previewColumns,
  builtColumns,
  outputFields,
  resolvedOrigins,
  samples,
  customFields,
}: OutputRowsInput): CompositeOutputRow[] {
  const dtypeOf = (name: string) => previewColumns.find((c) => c.name === name)?.dtype

  if (mode === 'visual') {
    // 可视化这一支：列 = 上次跑出来的列，但**来源**按定义算（`buildSql` 里那对
    // `来源别名 + 原列名`）。为什么不用后端扫出来的那份 `resolvedOrigins`：可视化这边
    // 改名、勾选都发生在生成 SQL 之前，来源表与原始列名在手边就有，别再多跑一次扫描。
    const byName = new Map(builtColumns.map((c) => [c.name, c]))
    return previewColumns
      .map((c) => {
        const product = byName.get(c.name)
        const originAlias = product?.alias ?? ''
        const custom = originAlias === '' ? customFields.get(c.name) : undefined
        const resolved = resolvedOrigins[c.name]
        return {
          source: c.name,
          name: c.name,
          dtype: c.dtype,
          sample: samples[c.name],
          origin: originAlias === '' ? (resolved ? resolved.alias : '自定义字段') : originAlias,
          originTitle:
            originAlias === ''
              ? resolved
                ? `${resolved.alias}.${resolved.column}`
                : `自定义字段：${custom?.expression ?? ''}`
              : `${originAlias}.${product?.column ?? ''}`,
        }
      })
      .filter((row) => {
        if (alias == null) return true
        if (row.origin === '自定义字段') {
          const custom = customFields.get(row.name)
          return custom !== undefined && custom.refs.some((ref) => ref.split('.')[0] === alias)
        }
        return row.origin === alias
      })
  }

  return outputFields
    .filter((f) => alias == null || resolvedOrigins[f.source]?.alias === alias)
    .map((f) => {
      const origin = resolvedOrigins[f.source]
      return {
        source: f.source,
        name: f.name,
        dtype: dtypeOf(f.source),
        sample: samples[f.source],
        origin: origin ? origin.alias : NO_ORIGIN,
        originTitle: origin ? `${origin.alias}.${origin.column}` : '这一列不是直接来自某个来源',
      }
    })
}
