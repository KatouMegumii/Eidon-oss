import { X } from 'lucide-react'
import { NO_ORIGIN } from '../../lib/fragmentSources'

/**
 * 「输出字段」列（配置页右侧，独立一列）。
 * * 这一列回答的问题是"**产物的列长什么样**"：叫什么、从哪来。**只读**——勾选与改名都在卡片里
 * 的字段列表上（那是唯一的入口，用户："右侧「输出字段」列转只读：去掉勾选与改名"），
 * 两处都能改的话就是两套入口、两份真相。
 *
 * 只有两样东西——字段名、来源；**类型与样例不在这里**（那是下一步「预览与字段」要看的东西，
 * 一列里塞五个字段只会什么都看不清），它们只进悬浮提示。
 *
 * 与「数据预览」分开而不是做成页签：这两件事是同时要看的——上面调关联、下面看结果、
 * 右边看产物的列。做成页签就得来回切，等于把它们变回两条串行的步骤。
 */
export interface OutputFieldRow {
  /** 内层列名（唯一键，也是投影里那一列的身份）。 */
  source: string
  /** 产物里的列名（用户在卡片里改过的）。 */
  name: string
  /** 「来源」列显示的文字：来源的表名 / `自定义字段` / `—`。 */
  origin: string
  /** 悬浮提示：完整引用（`订单明细.站点`）、派生列的表达式、或"不是直接来自某个来源"那句。 */
  originTitle?: string
  /** 类型（只用于悬浮提示，不占一列）。 */
  dtype?: string
  /** 样例值（同上）。 */
  sample?: string
}

export function CompositeOutputFieldsPanel({
  style,
  fields,
  /** 当前只看哪个来源的字段（`null` = 全部）。 */
  filterLabel,
  onClearFilter,
  /** 产物列名的问题（重名 / 全部去掉）：就在这一列里说清楚（错的是产物，这儿列的就是产物）。 */
  error,
  emptyHint = '待运行预览',
}: {
  style?: React.CSSProperties
  fields: OutputFieldRow[]
  filterLabel: string | null
  onClearFilter: () => void
  error?: string | null
  emptyHint?: string
}) {
  return (
    <aside className="cof" style={style} aria-label="输出字段">
      {/* 页头用与画布那一格**同一套类**（`.phead`）：高度、内边距、标题/计数样式完全一致 */}
      <div className="phead">
        <span className="phead__title">输出字段</span>
        <span className="phead__count">{fields.length}</span>
        {filterLabel && (
          <button
            type="button"
            className="cof__filter"
            onClick={onClearFilter}
            title="取消过滤，显示全部字段"
          >
            只看「{filterLabel}」
            <X size={11} />
          </button>
        )}
      </div>

      {error && <p className="cof__error">{error}</p>}

      {!error && fields.length === 0 ? (
        <p className="empty-hint">{emptyHint}</p>
      ) : (
        <div className="cof__scroll">
          <table className="ofields">
            <thead>
              <tr>
                <th className="ofields__name-col">字段名</th>
                <th className="ofields__origin-col">来源</th>
              </tr>
            </thead>
            <tbody>
              {fields.map((f) => (
                <tr key={f.source}>
                  <td
                    className="ofields__name"
                    title={[f.dtype, f.sample].filter(Boolean).join(' · ')}
                  >
                    {f.name}
                  </td>
                  <td className="ofields__origin" title={f.originTitle}>
                    <span className={f.origin === NO_ORIGIN ? 'ofields__none' : undefined}>
                      {f.origin}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </aside>
  )
}
