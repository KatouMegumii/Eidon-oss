import { useState, type ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'
import { FieldFormatPreviewTable, SchemaFieldList } from './ImportFieldConfig'
import type { SchemaField } from '../../lib/fileIngestApi'

/**
 * 「预览与字段」步的**唯一实现**（文件 / 粘贴 / 复合数据集 / 插件来源共用）。
 *
 * 抽出来的原因很直接：这一页在五个导入来源里长得一模一样（左边字段、右边数据预览），
 * 之前是五份复制粘贴的 JSX——每加一个来源就再抄一遍，改一处就要改五处（复合数据集那版
 * 甚至是重新写的，形状漂了）。现在结构只有一份，"和另外四个一致"不再靠人自觉。
 *
 * 只负责渲染与呈现，不持有业务状态：字段改名/改类型都回调给宿主，因为每个来源的
 * "改完之后落到哪儿"并不一样（文件是待落库的字段配置，复合是那段 SQL 的输出投影）。
 */
export function ImportPreviewStep({
  /** 左上角那行数据来源的名字（文件名 / 查询结果 / 报表名 / 数据集名）。 */
  sourceName,
  /** 右上角的规模摘要（各来源的措辞不同，所以由宿主给字符串）。 */
  meta,
  schema,
  rows,
  /**
   * 字段列表里点一行的入口（打开统一的字段编辑器：名称 + 类型 + 格式）。
   *
   * **不传 = 这一页只是展示**（复合数据集就是这样：产物的类型由那段 SQL 决定，格式也还没有
   * 落库的口子），而不是给一个"点得动但什么都不发生"的行。
   */
  onEditFormat,
  /** 解析提示（文件来源有；没有就不显示）。 */
  warnings,
}: {
  sourceName: string
  meta: string
  schema: SchemaField[]
  rows: Record<string, unknown>[]
  onEditFormat?: (ordinal: number) => void
  warnings?: string[]
}) {
  const [warningsOpen, setWarningsOpen] = useState(false)
  const hasWarnings = (warnings?.length ?? 0) > 0

  return (
    <>
      <div className="file-import-dialog__meta">
        <span className="file-import-dialog__filename">{sourceName}</span>
        {hasWarnings ? (
          <button
            type="button"
            className="file-import-dialog__rowcount file-import-dialog__rowcount--warn"
            aria-expanded={warningsOpen}
            title={warningsOpen ? '收起提示' : `${warnings!.length} 条提示，点击查看`}
            onClick={() => setWarningsOpen((v) => !v)}
          >
            <AlertTriangle size={13} />
            <span>{meta}</span>
            <span className="import-config__warnings-chevron">{warningsOpen ? '▾' : '▸'}</span>
          </button>
        ) : (
          <span className="file-import-dialog__rowcount">{meta}</span>
        )}
      </div>

      {warningsOpen && hasWarnings && (
        <div className="import-config__warnings-list">
          {warnings!.map((w, i) => (
            <p key={i} className="import-config__warning">
              {w}
            </p>
          ))}
        </div>
      )}

      <div className="wizard__split">
        <div className="wizard__split-col">
          <div className="wizard__box">
            <div className="wizard__box-title">字段</div>
            <SchemaFieldList
              fields={schema}
              onEdit={onEditFormat ? (ordinal) => onEditFormat(ordinal) : undefined}
            />
          </div>
        </div>
        <div className="wizard__split-col">
          <div className="wizard__box">
            <div className="wizard__box-title">数据预览（前 {rows.length} 行）</div>
            <FieldFormatPreviewTable fields={schema} rows={rows} />
          </div>
        </div>
      </div>
    </>
  )
}

/**
 * 确认页的一行摘要（五个来源共用同一行结构）。
 *
 * 为什么只抽"行"而不是整页：每个来源要说的东西不一样（来源/规模/导入后/输出字段…），
 * 硬套一个固定列表反而要塞一堆可选字段。行结构一致，就够了。
 */
export function ImportSummaryRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="wizard__summary-row">
      <span className="wizard__summary-label">{label}</span>
      {children}
    </div>
  )
}
