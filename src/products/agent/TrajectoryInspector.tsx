/**
 * 轨迹的右侧检查器（照 DSH 的事件详情）。
 *
 * **结构与类名照设计稿**：
 * `aside.agent-traj__details > (拖宽把手 / __details-header / __tabs / __body)`，
 * 头 42、页签 34、正文 13px、概述 `__overview > div > dt + dd`（94px 标签列）。
 *
 * 头是「kind 标签 或 请求 #N」+ 位置；页签只列**真有数据**的页。
 * 正文按 DSH 的读法渲染：助手正文与思考走 `MarkdownBody`（思考用 compact 档），
 * 图片出缩略图 + 灯箱，参数/结果用等宽 pre。
 * 宽度可拖（8px 热区，双击复位），跟 DSH 的 details resize 一致。
 *
 * 量不到的数字一律写「未记录」，不用 0 冒充 —— DSH 的口径，也是本仓的底线。
 * Esc 归面板管（先清时间线选区、再关详情），这里不再挂第二份。
 */
import { useEffect, useRef, useState } from 'react'
import { IconButton } from '../../components/controls/IconButton'
import { Splitter } from '../../components/controls/Splitter'
import { Tabs } from '../../components/controls/Tabs'
import { formatMessageClock } from '../../lib/ai/sessionDisplay'
import { formatTokensPerSecond } from '../../lib/ai/sessionStats'
import { formatDuration } from '../../lib/ai/transcript'
import { preview, throughput, type TrajectoryRecord } from '../../lib/ai/trajectoryView'
import { inspectorTabs, tabLabel, type InspectorTab } from '../../lib/ai/trajectoryInspect'
import { MarkdownBody } from './MarkdownBody'

const KIND_LABEL: Record<TrajectoryRecord['kind'], string> = {
  user: '用户',
  assistant: '助手',
  tool: '工具',
}

const NOT_RECORDED = '未记录'
const MIN_WIDTH = 320
const MAX_WIDTH = 440

function ms(value?: number | null): string {
  return typeof value === 'number' && value >= 0 ? formatDuration(value) : NOT_RECORDED
}

function location(record: TrajectoryRecord): string {
  return record.step > 0 ? `第 ${record.turn} 轮 · 第 ${record.step} 步` : `第 ${record.turn} 轮`
}

export function TrajectoryInspector({
  record,
  request,
  onOpenImage,
  onSelectTool,
  onClose,
}: {
  record: TrajectoryRecord
  /** 点圆点选中的请求号（跟当前记录对得上时才显示在头部）。 */
  request: number | null
  onOpenImage: (src: string, alt: string) => void
  onSelectTool: (id: string) => void
  onClose: () => void
}) {
  const tabs = inspectorTabs(record)
  const [tab, setTab] = useState<InspectorTab>(tabs[0] ?? 'overview')
  const [width, setWidth] = useState(0)
  const asideRef = useRef<HTMLElement | null>(null)

  // 挂载时把 CSS 的 clamp 默认宽量成数字：共享分隔条要一个可加减的起点。
  useEffect(() => {
    const measured = asideRef.current?.getBoundingClientRect().width
    if (measured) setWidth(Math.round(measured))
  }, [])

  const active = tabs.includes(tab) ? tab : (tabs[0] ?? 'overview')
  const tools = record.item?.tools ?? []
  const images = record.item?.images ?? []
  const showRequest = request !== null && record.request === request

  // 拖宽把手走 `<Splitter/>`（手势在 useSplitter、标记与 `--on` 在组件里）。
  const splitWidth = width || MIN_WIDTH

  return (
    <aside
      ref={asideRef}
      className="agent-traj__details"
      aria-label="事件详情"
      style={width > 0 ? { width } : undefined}
    >
      <Splitter
        axis="col"
        className="agent-traj__details-splitter"
        value={splitWidth}
        onChange={(next) => setWidth(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(next))))}
        min={MIN_WIDTH}
        homeValue={MAX_WIDTH}
        step={16}
        label="调整事件详情宽度"
        title="拖动调整大小；双击恢复默认宽度。"
        onDoubleClick={() => setWidth(0)}
      />

      {/* 分割条必须是**行**里的一个 flex 项才能撑满高（它是 1px 宽的竖线）；
          之前它直接躺在 `flex-direction: column` 的 aside 里，被压成 0 高 →
          那条线从来没画出来过（用户 2026-11-12："这里是不是少了一个分割线"）。 */}
      <div className="agent-traj__details-inner">
        <div className="agent-traj__details-header">
          <div className="agent-traj__details-title">
            {showRequest ? (
              <>
                <span className="agent-traj__request-dot" aria-hidden="true" />
                <span className="agent-traj__request-name">{`请求 #${request}`}</span>
              </>
            ) : (
              <span className={`agent-traj__kind agent-traj__kind--${record.kind}`}>
                <span className="agent-traj__kind-label">{KIND_LABEL[record.kind]}</span>
              </span>
            )}
            <span className="agent-traj__location">{location(record)}</span>
          </div>
          <IconButton label="关闭详情" variant="danger" onClick={onClose}>
            <span aria-hidden="true">×</span>
          </IconButton>
        </div>

        {tabs.length > 1 ? (
          <Tabs
            items={tabs.map((item) => ({ id: item, label: tabLabel(item) }))}
            value={active}
            onChange={setTab}
            className="agent-traj__tabs"
            itemClassName="agent-traj__tab"
            ariaLabel="事件详情"
          />
        ) : null}

        <div className="agent-traj__body" role="tabpanel">
          {active === 'overview' ? (
            <Overhead record={record} images={images.length} tools={tools.length} />
          ) : null}

          {active === 'content' ? (
            record.kind === 'assistant' && record.item?.text.trim() ? (
              <div className="agent-traj__md">
                <MarkdownBody text={record.item.text} />
              </div>
            ) : (
              <pre className="agent-traj__payload">{record.item?.text.trim() || NOT_RECORDED}</pre>
            )
          ) : null}

          {active === 'thinking' ? (
            <div className="agent-traj__md agent-traj__md--compact">
              <MarkdownBody text={record.item?.thinking ?? ''} variant="compact" />
            </div>
          ) : null}

          {active === 'tools' ? (
            <ul className="agent-traj__tools">
              {tools.map((tool) => (
                <li key={tool.id}>
                  <button
                    type="button"
                    className="agent-traj__tools-row"
                    onClick={() => onSelectTool(`${record.item?.id}:tool:${tool.id}`)}
                  >
                    <span className="agent-traj__tool-name">{tool.name}</span>
                    <span className="agent-traj__tool-args">{preview(tool.args)}</span>
                    <span className="agent-traj__meta">{ms(tool.durationMs)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          {active === 'usage' ? <UsagePanel record={record} /> : null}

          {active === 'params' ? (
            <pre className="agent-traj__payload">
              {JSON.stringify(record.tool?.args ?? {}, null, 2)}
            </pre>
          ) : null}

          {active === 'result' ? (
            <pre
              className={
                record.error
                  ? 'agent-traj__payload agent-traj__payload--error'
                  : 'agent-traj__payload'
              }
            >
              {record.tool?.resultText || NOT_RECORDED}
            </pre>
          ) : null}

          {active === 'raw' ? (
            <pre className="agent-traj__payload">{JSON.stringify(rawOf(record), null, 2)}</pre>
          ) : null}

          {images.length > 0 && active !== 'raw' ? (
            <div className="agent-traj__images">
              {images.map((image, index) => {
                const src = `data:${image.mimeType};base64,${image.data}`
                return (
                  <button
                    key={`${index}:${image.mimeType}`}
                    type="button"
                    className="agent-traj__thumb"
                    aria-label={`图片 ${index + 1}`}
                    onClick={() => onOpenImage(src, `图片 ${index + 1}`)}
                  >
                    <img src={src} alt="" />
                  </button>
                )
              })}
            </div>
          ) : null}
        </div>
      </div>
    </aside>
  )
}

/** 原始内容：助手给消息 JSON，工具给「名字 + 参数 + 结果」。 */
function rawOf(record: TrajectoryRecord): unknown {
  if (record.kind === 'tool') {
    return { name: record.tool?.name, args: record.tool?.args, result: record.tool?.resultText }
  }
  const item = record.item
  if (!item) return {}
  return {
    id: item.id,
    role: item.role,
    timestamp: item.timestamp ?? null,
    usage: item.usage ?? null,
    timing: item.timing ?? null,
    text: item.text,
    thinking: item.thinking || undefined,
  }
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}

function Overhead({
  record,
  images,
  tools,
}: {
  record: TrajectoryRecord
  images: number
  tools: number
}) {
  const speed = throughput(record)
  const status = record.error ? '失败' : record.item?.stopped ? '已停止' : '已完成'

  if (record.kind === 'user') {
    return (
      <dl className="agent-traj__overview">
        <Row label="时间" value={record.at ? formatMessageClock(record.at) : NOT_RECORDED} />
        <Row label="图片" value={images > 0 ? `${images} 张` : '无'} />
      </dl>
    )
  }

  if (record.kind === 'tool') {
    return (
      <dl className="agent-traj__overview">
        <Row label="工具" value={record.tool?.name ?? NOT_RECORDED} />
        <Row
          label="状态"
          value={
            record.tool?.status === 'running'
              ? '运行中'
              : record.tool?.status === 'error'
                ? '失败'
                : '完成'
          }
        />
        <Row label="开始时间" value={record.at ? formatMessageClock(record.at) : NOT_RECORDED} />
        <Row label="耗时" value={ms(record.durationMs)} />
        {/* 派发时刻是量到的还是推的，写清楚（老会话没有这一格）。 */}
        <Row label="计时来源" value={record.derivedStart ? '由本步耗时推算' : '会话时间戳'} />
      </dl>
    )
  }

  const decode =
    typeof record.durationMs === 'number' && typeof record.ttftMs === 'number'
      ? Math.max(0, record.durationMs - record.ttftMs)
      : null

  return (
    <dl className="agent-traj__overview">
      <Row label="开始时间" value={record.at ? formatMessageClock(record.at) : NOT_RECORDED} />
      <Row label="总时长" value={ms(record.durationMs)} />
      <Row label="首 token" value={ms(record.ttftMs)} />
      <Row label="生成" value={decode === null ? NOT_RECORDED : formatDuration(decode)} />
      <Row
        label="吞吐"
        value={speed === null ? NOT_RECORDED : `${formatTokensPerSecond(speed)} tok/s`}
      />
      <Row label="状态" value={status} />
      <Row label="计时来源" value="会话时间戳" />
      {tools > 0 ? <Row label="工具调用" value={`${tools} 个`} /> : null}
    </dl>
  )
}

/** 用量：本次请求 +（有的话）本轮累计，与 DSH 的 `usageGroup` 同一读法。 */
function UsagePanel({ record }: { record: TrajectoryRecord }) {
  const usage = record.usage
  const turn = record.item?.turnUsage

  return (
    <div className="agent-traj__usage">
      <div className="agent-traj__usage-group">
        <p className="agent-traj__usage-heading">本次请求</p>
        <dl className="agent-traj__overview">
          <Row label="输入" value={`${usage?.input ?? 0}`} />
          <Row label="缓存读取" value={`${usage?.cacheRead ?? 0}`} />
          <Row label="缓存写入" value={`${usage?.cacheWrite ?? 0}`} />
          <Row label="输出" value={`${usage?.output ?? 0}`} />
        </dl>
      </div>

      {turn ? (
        <div className="agent-traj__usage-group">
          <p className="agent-traj__usage-heading">本轮累计</p>
          <dl className="agent-traj__overview">
            <Row label="调用" value={`${turn.calls} 次`} />
            <Row label="输入" value={`${turn.input}`} />
            <Row label="缓存读取" value={`${turn.cacheRead}`} />
            <Row label="输出" value={`${turn.output}`} />
            <Row label="合计" value={`${turn.totalTokens}`} />
          </dl>
        </div>
      ) : null}
    </div>
  )
}
