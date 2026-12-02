/**
 * 工具卡片：**按工具类型渲染**（P7 · 前端打磨）。
 *
 * 之前所有工具结果都长一样：一行"工具名 + 状态"，点开倒一段 JSON。
 * 但"这个工具的结果长什么样"本来就是它自己的事 —— 数据集画像是一张字段表、
 * 页面布局是一串组件、画布改动是一行人话。整段倒 JSON 是把理解成本推给用户。
 *
 * 三条口径：
 * 1. **收窄失败就退回原始 JSON**（`toolViews.ts` 每个收窄都真的查形状）——
 *    老会话、被截断的记录、将来换了形状的工具，都不该让卡片白屏。
 * 2. **常态不铺说明**：卡片只显示"名字 + 状态 + 一行摘要"，点开才是细节。
 * 3. 结构化结果也**照样能看原文**（"原始"那一档）—— 排障时最有用。
 */
import { useState } from 'react'
import type { ToolCardView } from '../../lib/ai/transcript'
import {
  asAskAnswersView,
  asDatasetDetailView,
  asDatasetListView,
  asLayoutView,
  asPatchView,
  asProfileView,
  asProjectListView,
  asRowsResultView,
  asTodoView,
  formatRatio,
} from '../../lib/ai/toolViews'
import { summarizeTodos } from '../../lib/ai/todo'
import { getPageBridge } from '../../lib/bridges'
import { findTool } from '../../lib/ai/toolRegistry'
import { registerBuiltinTools } from '../../lib/ai/builtinTools'
import { formatDuration } from '../../lib/ai/transcript'
import { DisclosureRow, StateDot, type DotState } from './transcriptPrimitives'
import { TodoBody } from './TodoCard'

/** 工具状态 → 状态点的状态。 */
const DOT: Record<ToolCardView['status'], DotState> = {
  running: 'ongoing',
  ok: 'done',
  error: 'error',
}

/** 提问的结果：问过什么、用户选了什么（浮窗答完就收，记录留在这里）。 */
function AskAnswersBody({ details }: { details: unknown }) {
  const view = asAskAnswersView(details)
  if (view === null) return null

  return (
    <div className="agent-tool__table">
      {view.items.map((item, index) => (
        <div key={`${item.question}-${index}`} className="agent-tool__field">
          <span className="agent-tool__field-name">{item.question}</span>
          <span className="agent-tool__field-range">
            {[...item.selected, ...(item.custom === null ? [] : [item.custom])].join('、')}
          </span>
        </div>
      ))}
    </div>
  )
}

/**
 * 工具的人话名字。
 *
 * 从**注册表**里取（`EidonTool.label` 本来就写着"读数据概况"这种话），
 * 而不是在这里再维护一份映射 —— 那又会是同一个事实存两处。
 */
function toolLabel(name: string): string {
  registerBuiltinTools()
  return findTool(name)?.label ?? name
}

/** 改动类型 → 卡片上那一行的说法（跟画布高亮同一套：新增/修改/删除）。 */
const CHANGE_LABEL: Record<'add' | 'update' | 'remove', string> = {
  add: '新增',
  update: '修改',
  remove: '删除',
}

/** 卡片收起来时那一行摘要：一眼看出"它干了什么 / 拿到了什么"。 */
function summarize(tool: ToolCardView): string {
  if (tool.status === 'running') return '正在执行'
  if (tool.status === 'error') return tool.resultText.split('\n')[0]?.slice(0, 80) ?? ''

  const profile = asProfileView(tool.details)
  if (profile) return `${profile.rowCount} 行 · ${profile.fieldCount} 字段`

  const layout = asLayoutView(tool.details)
  if (layout) return `${layout.nodeCount} 个组件`

  const patch = asPatchView(tool.details)
  if (patch) return patch.lines.join(' · ')

  const datasets = asDatasetListView(tool.details)
  if (datasets) return `${datasets.total} 个数据集`

  const detail = asDatasetDetailView(tool.details)
  if (detail) return `${detail.name} · ${detail.versionCount} 个版本`

  const projects = asProjectListView(tool.details)
  if (projects) return `${projects.total} 个项目`

  const rows = asRowsResultView(tool.details)
  if (rows)
    return `${rows.rows.length} 行 × ${rows.columns.length} 列${rows.truncated ? '（已截断）' : ''}`

  const todos = asTodoView(tool.details)
  if (todos) return summarizeTodos(todos.todos)

  const ask = asAskAnswersView(tool.details)
  if (ask) {
    return ask.items
      .map((item) => [...item.selected, ...(item.custom === null ? [] : [item.custom])].join('、'))
      .filter((answer) => answer !== '')
      .join(' · ')
  }

  return ''
}

function ProfileBody({ details }: { details: unknown }) {
  const view = asProfileView(details)
  if (!view) return null

  return (
    <div className="agent-tool__table">
      {view.quality.length > 0 && (
        <div className="agent-tool__quality">{view.quality.join(' · ')}</div>
      )}
      {view.fields.map((f) => (
        <div key={f.name} className="agent-tool__field">
          <span className="agent-tool__field-name">{f.name}</span>
          <span className="agent-tool__field-type">{f.dtype}</span>
          <span className="agent-tool__field-stat" title="空值比例">
            {formatRatio(f.nullRatio)}
          </span>
          <span className="agent-tool__field-stat" title="不同值个数">
            {f.uniqueCount}
          </span>
          <span className="agent-tool__field-range">
            {f.min !== null && f.max !== null ? `${f.min} ~ ${f.max}` : ''}
          </span>
        </div>
      ))}
      {view.truncated && <div className="agent-tool__more">字段过多，只显示了一部分</div>}
    </div>
  )
}

function LayoutBody({ details }: { details: unknown }) {
  const view = asLayoutView(details)
  if (!view) return null

  return (
    <div className="agent-tool__table">
      <div className="agent-tool__page">
        {view.pageName} · {view.pageWidth}×{view.pageHeight}
      </div>
      {view.nodes.map((n) => (
        <div key={n.id} className="agent-tool__field">
          <span className="agent-tool__field-name">{n.name || n.id}</span>
          <span className="agent-tool__field-type">{n.kind}</span>
          <span className="agent-tool__field-range">
            {Math.round(n.x)},{Math.round(n.y)} · {Math.round(n.w)}×{Math.round(n.h)}
          </span>
          {n.locked && <span className="agent-tool__field-stat">锁定</span>}
        </div>
      ))}
      {view.truncated && <div className="agent-tool__more">组件过多，只显示了一部分</div>}
    </div>
  )
}

function PatchBody({ details }: { details: unknown }) {
  const view = asPatchView(details)
  // 画布开着才谈得上"定位" —— 没有编辑器时那几行就是纯文本，
  // 不做成一个点了没反应的按钮。
  const bridge = getPageBridge()
  if (!view) return null

  return (
    <div className="agent-tool__table">
      {view.changes.length > 0
        ? view.changes.map((c, i) => (
            <button
              key={`${c.id}-${i}`}
              type="button"
              className="agent-tool__line agent-tool__line--go"
              disabled={!bridge}
              onClick={() => getPageBridge()?.locate(c.id)}
            >
              <span className={`agent-tool__kind agent-tool__kind--${c.kind}`}>
                {CHANGE_LABEL[c.kind]}
              </span>
              {c.label || c.id}
            </button>
          ))
        : view.lines.map((line, i) => (
            <div key={`${line}-${i}`} className="agent-tool__line">
              {line}
            </div>
          ))}
      {/* 锁定的组件没被动过 —— 如实说，别装作改成了。 */}
      {view.skippedLocked.length > 0 && (
        <div className="agent-tool__skipped">锁定的组件已跳过：{view.skippedLocked.join('、')}</div>
      )}
    </div>
  )
}

function DatasetBody({ details }: { details: unknown }) {
  const view = asDatasetListView(details)
  if (!view) return null

  return (
    <div className="agent-tool__table">
      {view.datasets.map((dataset, i) => (
        <div key={`${dataset.name}-${i}`} className="agent-tool__field">
          <span className="agent-tool__field-name">{dataset.name}</span>
          <span className="agent-tool__field-type">{dataset.source}</span>
          {dataset.version && <span className="agent-tool__field-stat">{dataset.version}</span>}
          {dataset.rowCount !== null && (
            <span className="agent-tool__field-stat">{dataset.rowCount} 行</span>
          )}
          {dataset.projects.length > 0 && (
            <span className="agent-tool__field-range">{dataset.projects.join('、')}</span>
          )}
        </div>
      ))}
      {view.omitted > 0 && <div className="agent-tool__more">还有 {view.omitted} 个没列出</div>}
    </div>
  )
}

function DatasetDetailBody({ details }: { details: unknown }) {
  const view = asDatasetDetailView(details)
  if (!view) return null

  return (
    <div className="agent-tool__table">
      <div className="agent-tool__page">
        {view.name} · {view.versionCount} 个版本
      </div>
      {view.versions.map((version, i) => (
        <div key={`${version.version}-${i}`} className="agent-tool__field">
          <span className="agent-tool__field-name">{version.version}</span>
          <span className="agent-tool__field-type">{version.status}</span>
          {version.rows !== null && (
            <span className="agent-tool__field-stat">{version.rows} 行</span>
          )}
          <span className="agent-tool__field-range">{version.createdAt}</span>
        </div>
      ))}
    </div>
  )
}

function ProjectBody({ details }: { details: unknown }) {
  const view = asProjectListView(details)
  if (!view) return null

  return (
    <div className="agent-tool__table">
      {view.projects.map((project, i) => (
        <div key={`${project.name}-${i}`} className="agent-tool__field">
          <span className="agent-tool__field-name">{project.name}</span>
          <span className="agent-tool__field-range">{project.description}</span>
          <span className="agent-tool__field-stat">{project.updatedAt}</span>
        </div>
      ))}
      {view.omitted > 0 && <div className="agent-tool__more">还有 {view.omitted} 个没列出</div>}
    </div>
  )
}

function RowsBody({ details }: { details: unknown }) {
  const view = asRowsResultView(details)
  if (!view) return null

  return (
    <div className="agent-tool__table">
      {view.columns.length > 0 && (
        <div className="agent-tool__grid">
          <div className="agent-tool__grid-row agent-tool__grid-row--head">
            {view.columns.map((column, i) => (
              <span key={i} className="agent-tool__grid-cell" title={column}>
                {column}
              </span>
            ))}
          </div>
          {view.rows.map((row, i) => (
            <div className="agent-tool__grid-row" key={i}>
              {view.columns.map((_, j) => (
                <span key={j} className="agent-tool__grid-cell" title={row[j] ?? ''}>
                  {row[j] ?? ''}
                </span>
              ))}
            </div>
          ))}
        </div>
      )}
      {view.notes.length > 0 && <div className="agent-tool__quality">{view.notes.join(' · ')}</div>}
    </div>
  )
}

export function ToolCard({ tool }: { tool: ToolCardView }) {
  const [open, setOpen] = useState(false)
  /** 点"原始"就只看原文（排障时最有用）。 */
  const [raw, setRaw] = useState(false)
  const hasDetail = tool.resultText.length > 0
  const summary = summarize(tool)

  const typed =
    tool.status === 'ok' ? (
      asProfileView(tool.details) ? (
        <ProfileBody details={tool.details} />
      ) : asLayoutView(tool.details) ? (
        <LayoutBody details={tool.details} />
      ) : asPatchView(tool.details) ? (
        <PatchBody details={tool.details} />
      ) : asDatasetListView(tool.details) ? (
        <DatasetBody details={tool.details} />
      ) : asDatasetDetailView(tool.details) ? (
        <DatasetDetailBody details={tool.details} />
      ) : asProjectListView(tool.details) ? (
        <ProjectBody details={tool.details} />
      ) : asRowsResultView(tool.details) ? (
        <RowsBody details={tool.details} />
      ) : asTodoView(tool.details) ? (
        <TodoBody details={tool.details} />
      ) : asAskAnswersView(tool.details) ? (
        <AskAnswersBody details={tool.details} />
      ) : null
    ) : null

  // 跑完才有时长可显示；跑着的时候那一行自己是转圈 + 微光，已经说明"在动"。
  const duration =
    tool.status !== 'running' && tool.durationMs && tool.durationMs > 0
      ? formatDuration(tool.durationMs)
      : null

  return (
    <DisclosureRow
      leading={<StateDot state={DOT[tool.status]} />}
      title={toolLabel(tool.name)}
      collapsedContent={summary}
      trailing={duration}
      expanded={open && hasDetail}
      onToggle={() => hasDetail && setOpen((v) => !v)}
      running={tool.status === 'running'}
      tone={tool.status === 'error' ? 'error' : undefined}
    >
      {/* 错误与"没认出来的形状"就直接给原文；认出来的给结构化视图，并留一个看原文的入口。 */}
      {tool.status === 'error' || !typed ? (
        <pre className="agent-tool__raw">{tool.resultText}</pre>
      ) : raw ? (
        <pre className="agent-tool__raw">{tool.resultText}</pre>
      ) : (
        typed
      )}
      {tool.status === 'ok' && typed && (
        <button type="button" className="agent-tool__toggle" onClick={() => setRaw((v) => !v)}>
          {raw ? '结构化' : '原始'}
        </button>
      )}
    </DisclosureRow>
  )
}
