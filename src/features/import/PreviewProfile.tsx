/**
 * 数据预览右栏的"列画像"小组件：占比行 / 列画像 / 比值图。
 *
 * 从 `DataVersionPreview.tsx` 拆出（2026-10-22，大文件拆分第 2 刀）。
 * 这三块只吃 `field / rowCount` 这类只读数据，不碰筛选状态 —— 所以能整块搬走。
 */
import { useState } from 'react'
import { PointTip } from '../../components/controls/TipLayer'
import { fmtRangeVal } from '../../lib/displayFormat'
import type { FieldProfile } from '../../lib/fileIngestApi'

/** 占比行：枚举值（左对齐，默认 24 字符截断）+ 占比数字（右对齐）。
 *  完整值用原生 title 悬浮展示。 */
function PctRow({ label, pct, title }: { label: string; pct: number; title?: string }) {
  return (
    <span className="cp-pctrow" title={title}>
      <span className="cp-pctrow__label" title={label}>
        {label}
      </span>
      <span className="cp-pctrow__pct">{Math.round(pct)}%</span>
    </span>
  )
}

/** 列内 Profile（Data Wrangler 对齐）：
 *  栏1（所有类型）：缺少 / 非重复 — 绝对值 + 占比；
 *  分隔线后类型区（顶部对齐）：
 *    数值：20 桶直方图（hover 显示区间+数量）+ 底部 最小/最大 刻度；
 *    非数值：Top3 占比图（其余归「其他」；布尔为 是/否）。
 *  全部真实数据（profile_version DuckDB 聚合）。 */
export function ColumnProfile({ field, rowCount }: { field: FieldProfile; rowCount: number }) {
  const nullPct = Math.round(field.null_ratio * 100)
  const uniquePct = rowCount > 0 ? Math.round((field.unique_count / rowCount) * 100) : 0
  const hasRange = field.min != null && field.max != null
  const isNumeric =
    field.dtype === 'integer' || field.dtype === 'decimal' || field.dtype === 'float'
  const isBool = field.dtype === 'boolean'
  const hist = field.histogram
  const boolTotal =
    field.bool_true_count != null && field.bool_false_count != null
      ? field.bool_true_count + field.bool_false_count
      : 0
  // 直方图 hover 浮层（Highcharts tooltip 风格：区间 + Count）。
  const [histTip, setHistTip] = useState<{
    x: number
    y: number
    from: string
    to: string
    count: number
  } | null>(null)

  return (
    <>
      {/* 栏1：缺少 / 非重复 — label 左、值右（Data Wrangler stats-row） */}
      <div className="cp-stats">
        <span className="cp-stat-row">
          <span className="cp-stat-label">缺少</span>
          <b>
            {field.null_count.toLocaleString()} ({nullPct}%)
          </b>
        </span>
        <span className="cp-stat-row">
          <span className="cp-stat-label">非重复</span>
          <b>
            {field.unique_count.toLocaleString()} ({uniquePct}%)
          </b>
        </span>
      </div>
      <div className="cp-divider" />
      {/* 类型区（顶部对齐；数值直方图更高，非数值占比图下方留空） */}
      <div className="cp-body">
        {isNumeric && hist && hist.length > 0 ? (
          <>
            <div
              className="cp-hist"
              onMouseLeave={() => setHistTip(null)}
              onMouseMove={(e) => {
                // 扫过整列柱状区即按鼠标 x 映射到对应桶显示 count（不用精确命中单条）。
                const rect = e.currentTarget.getBoundingClientRect()
                const rel = (e.clientX - rect.left) / Math.max(1, rect.width)
                const idx = Math.min(hist.length - 1, Math.max(0, Math.floor(rel * hist.length)))
                const b = hist[idx]
                setHistTip({ x: e.clientX, y: e.clientY, from: b.from, to: b.to, count: b.count })
              }}
            >
              {hist.map((b, i) => (
                <i
                  key={i}
                  style={{
                    height: `${(b.count / Math.max(1, ...hist.map((h) => h.count))) * 100}%`,
                  }}
                />
              ))}
              {/* 钉在指针右上方（区间 + Count）；挂 body，贴窗口边时挪进来 */}
              <PointTip
                point={histTip && { x: histTip.x + 12, y: histTip.y - 34 }}
                className="cp-hist-tip"
              >
                {histTip && (
                  <>
                    <span className="cp-hist-tip__range">
                      {histTip.from === histTip.to
                        ? histTip.from
                        : `${histTip.from} – ${histTip.to}`}
                    </span>
                    <span className="cp-hist-tip__count">
                      Count: {histTip.count.toLocaleString()}
                    </span>
                  </>
                )}
              </PointTip>
            </div>
            {hasRange && (
              <div className="cp-hist-axis">
                <span title={field.min!}>最小 {fmtRangeVal(field.min!)}</span>
                <span title={field.max!}>最大 {fmtRangeVal(field.max!)}</span>
              </div>
            )}
          </>
        ) : isNumeric && hasRange ? (
          <>
            <span className="cp-stat-row" title={field.max!}>
              最大 <b>{fmtRangeVal(field.max!)}</b>
            </span>
            <span className="cp-stat-row" title={field.min!}>
              最小 <b>{fmtRangeVal(field.min!)}</b>
            </span>
          </>
        ) : (
          <RatioChart field={field} rowCount={rowCount} boolTotal={boolTotal} isBool={isBool} />
        )}
      </div>
    </>
  )
}

/** 非数值占比图：布尔 是/否；其余 Top3 + 其他（顶部对齐，下方留空）。 */
function RatioChart({
  field,
  rowCount,
  boolTotal,
  isBool,
}: {
  field: FieldProfile
  rowCount: number
  boolTotal: number
  isBool: boolean
}) {
  if (isBool && boolTotal > 0) {
    return (
      <div className="cp-toplist">
        <PctRow
          label="是"
          pct={(field.bool_true_count! / boolTotal) * 100}
          title={`是 · ${field.bool_true_count!.toLocaleString()} 行`}
        />
        <PctRow
          label="否"
          pct={(field.bool_false_count! / boolTotal) * 100}
          title={`否 · ${field.bool_false_count!.toLocaleString()} 行`}
        />
      </div>
    )
  }
  if (field.top_values.length > 0 && rowCount > 0) {
    const top = field.top_values
    const sum = top.slice(0, 3).reduce((a, t) => a + t.count, 0)
    const rest = rowCount - sum
    return (
      <div className="cp-toplist">
        {top.slice(0, 3).map((t) => (
          <PctRow
            key={t.value}
            label={t.value}
            pct={(t.count / rowCount) * 100}
            title={`${t.value} · ${t.count.toLocaleString()} 行`}
          />
        ))}
        {rest > 0 && (
          <PctRow
            label="其他"
            pct={(rest / rowCount) * 100}
            title={`其他 · ${rest.toLocaleString()} 行`}
          />
        )}
      </div>
    )
  }
  return null
}
