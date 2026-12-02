/**
 * 时间概览（照 DSH 的三泳道）。
 *
 * **结构、类名、状态属性全部照设计稿**：
 * `__tl > __tl-plot > (__tl-labels | __tl-track > __tl-boundaries / __tl-lanes / __tl-hover /
 * __tl-sel / __tl-edges)`。span 按**完整时间域**定位（`--left` / `--width`），视口靠
 * `--tl-domain-left` / `--tl-domain-width` 这组 domain transform 平移缩放 —— 缩放不重排。
 *
 * **两种投影**（工具栏那枚「时长」）：
 *   `sequence`（默认，DSH 的「等宽序列」）：每条占 1/N —— 真实会话里"用户想了几分钟"的空闲
 *      远大于模型耗时，按真实时间画几乎全是空白，条挤成一根根细线。
 *   `duration`（按实际时长）：横轴是真实时间，助手条分首 token 等待 / 解码两段。
 *   投影只影响**位置**，气泡里的时刻与时长永远是真实值。
 *
 * 判定逻辑照源码：点 span = 清选区 + 选中该记录；点空白 = 最小宽度选区 + 聚焦最近一条；
 * 拖动 = 区间；右键点 = 清选区；右键拖 = 平移；双击 = 清选区；滚轮 = 以指针为锚缩放。
 *
 * 手势走全仓唯一那份锁（`lockDrag('scrub')`）：按下那一刻 `preventDefault`，
 * 整窗禁选文字 + 锁光标；这块面自己 `user-select:none`。
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { lockDrag, unlockDrag } from '../../lib/splitterDrag'
import type { TimelineModel } from '../../lib/ai/trajectoryTimeline'
import { buildLayout, idsInPositions, nearestId } from '../../lib/ai/trajectoryProjection'
import { Span } from './TrajectorySpan'
import { TimelineTip } from './TrajectoryTip'
import { spanTipText } from './trajectorySpanTip'
import { useSpanTip } from './useSpanTip'

const LANE_LABELS = ['输入', '模型', '工具'] as const
/** 小于这个位移按"点一下"处理（DSH 的判据）。 */
const DRAG_THRESHOLD_PX = 3

/** 时间域上的区间（0–1）。 */
export interface TrajectoryRange {
  a: number
  b: number
}

type View = TrajectoryRange

type Gesture =
  | { mode: 'brush'; originX: number; originTime: number; index: number | null; moved: boolean }
  | { mode: 'pan'; originX: number; view: View; moved: boolean }

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value))

const FULL: View = { a: 0, b: 1 }

export function TrajectoryTimeline({
  model,
  sequence,
  selected = null,
  matches = null,
  range,
  onRange,
  onFocus,
  onSelect,
}: {
  model: TimelineModel
  /** 序列投影（每条占 1/N）；关掉 = 按真实时长。 */
  sequence: boolean
  /** 当前选中的记录：它的条画一圈强调色（`data-current`）。 */
  selected?: string | null
  /** 搜索命中的记录：没命中的压暗（`data-search-match=false`）。 */
  matches?: ReadonlySet<string> | null
  /** 已提交的选区（时间域 0–1）；`null` = 没选区。 */
  range: TrajectoryRange | null
  onRange: (next: TrajectoryRange | null) => void
  onFocus: (ids: Set<string> | null) => void
  onSelect: (id: string) => void
}) {
  const trackRef = useRef<HTMLDivElement | null>(null)
  const gestureRef = useRef<Gesture | null>(null)
  const pointer = useRef({ x: 0, y: 0 })
  const { tip, hide: hideTip, schedule: scheduleTip, follow: followTip } = useSpanTip()
  const [view, setView] = useState<View>(FULL)
  const [hover, setHover] = useState<number | null>(null)
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)
  const [panning, setPanning] = useState(false)
  const [dragging, setDragging] = useState(false)

  const width = Math.max(0.000001, view.b - view.a)
  const layout = useMemo(() => buildLayout(model, sequence), [model, sequence])
  const count = Math.max(1, model.spans.length)

  const fracAt = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect()
    // 宽度为 0（还没布局 / 测试环境）时按 1px 兜底：点 span 只需要命中，不需要坐标。
    const rectWidth = Math.max(1, rect?.width ?? 1)
    const left = rect?.left ?? 0
    return view.a + clamp((clientX - left) / rectWidth, 0, 1) * width
  }

  const indexAt = (target: EventTarget | null): number | null => {
    const el = (target as HTMLElement | null)?.closest?.('[data-timeline-record-index]')
    if (!(el instanceof HTMLElement)) return null
    const raw = el.dataset.timelineRecordIndex
    return raw === undefined ? null : Number(raw)
  }

  const endGesture = () => {
    gestureRef.current = null
    setPanning(false)
    setDragging(false)
    unlockDrag()
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
  }

  const onMove = (event: PointerEvent) => {
    const gesture = gestureRef.current
    if (!gesture) return
    const dx = event.clientX - gesture.originX
    if (Math.abs(dx) >= DRAG_THRESHOLD_PX) gesture.moved = true

    if (gesture.mode === 'brush') {
      onRange({ a: gesture.originTime, b: fracAt(event.clientX) })
      setDragging(gesture.moved)
      const idx = indexAt(event.target)
      setHoveredIndex((current) => (current === idx ? current : idx))
      return
    }

    const rect = trackRef.current?.getBoundingClientRect()
    const rectWidth = Math.max(1, rect?.width ?? 1)
    const shift = (dx / rectWidth) * (gesture.view.b - gesture.view.a)
    const a = clamp(gesture.view.a - shift, 0, Math.max(0, 1 - (gesture.view.b - gesture.view.a)))
    setView({ a, b: a + (gesture.view.b - gesture.view.a) })
  }

  const onUp = (event: PointerEvent) => {
    const gesture = gestureRef.current
    if (!gesture) return

    if (gesture.mode === 'pan') {
      if (!gesture.moved) {
        onRange(null)
        onFocus(null)
      }
      endGesture()
      return
    }

    const click = Math.abs(event.clientX - gesture.originX) < DRAG_THRESHOLD_PX

    if (click && gesture.index !== null) {
      // 点 span：清选区 + 选中那一条（开详情）。
      const span = model.spans[gesture.index]
      onRange(null)
      onFocus(null)
      endGesture()
      hideTip()
      if (span) onSelect(span.id)
      return
    }

    if (click) {
      // 点空白：最小宽度选区（= 一条的槽位）+ 聚焦最近的一条，不打开详情。
      const center = fracAt(event.clientX)
      const slot = 1 / count
      const start = Math.max(0, center - slot / 2)
      onRange({ a: start, b: Math.min(1, start + slot) })
      const nearest = nearestId(model, layout, center)
      onFocus(nearest === null ? null : new Set([nearest]))
      endGesture()
      return
    }

    const from = fracAt(gesture.originX)
    const to = fracAt(event.clientX)
    onRange({ a: Math.min(from, to), b: Math.max(from, to) })
    onFocus(idsInPositions(model, layout, from, to))
    endGesture()
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!model.hasTiming) return
    if (event.button !== 0 && event.button !== 2) return
    // 按下那一刻就拦：否则拖动会选中底下的文字。
    event.preventDefault()
    hideTip()

    if (event.button === 2) {
      gestureRef.current = { mode: 'pan', originX: event.clientX, view, moved: false }
      setPanning(true)
    } else {
      const at = fracAt(event.clientX)
      gestureRef.current = {
        mode: 'brush',
        originX: event.clientX,
        originTime: at,
        index: indexAt(event.target),
        moved: false,
      }
      onRange({ a: at, b: at })
    }
    lockDrag('scrub')
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  // 滚轮缩放：React 的 wheel 是 passive 的，preventDefault 会失效，所以自己挂。
  useEffect(() => {
    const track = trackRef.current
    if (!track || !model.hasTiming) return undefined
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = track.getBoundingClientRect()
      const rectWidth = Math.max(1, rect.width)
      const anchorFrac = clamp((event.clientX - rect.left) / rectWidth, 0, 1)
      const anchor = view.a + anchorFrac * width
      const minWidth = Math.min(sequence ? 4 / count : 0.02, 1)
      const nextWidth = clamp(width * Math.exp(event.deltaY * 0.0015), minWidth, 1)
      if (nextWidth >= 0.999) {
        setView(FULL)
        return
      }
      const a = clamp(anchor - anchorFrac * nextWidth, 0, 1 - nextWidth)
      setView({ a, b: a + nextWidth })
    }
    track.addEventListener('wheel', onWheel, { passive: false })
    return () => track.removeEventListener('wheel', onWheel)
  })

  useEffect(() => () => unlockDrag(), [])

  const band = range
    ? ((): { left: number; right: number } => {
        const a = clamp((Math.min(range.a, range.b) - view.a) / width, 0, 1)
        const b = clamp((Math.max(range.a, range.b) - view.a) / width, 0, 1)
        return { left: Math.min(a, b), right: Math.max(a, b) }
      })()
    : null

  const domainVars = {
    '--tl-domain-left': `${(-view.a / width) * 100}%`,
    '--tl-domain-width': `${(1 / width) * 100}%`,
  } as CSSProperties

  return (
    <>
      <div className="agent-traj__tl" role="group" aria-label="时间线概览">
        <div className="agent-traj__tl-plot">
          <div className="agent-traj__tl-labels" aria-hidden="true">
            {LANE_LABELS.map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>

          <div
            ref={trackRef}
            className="agent-traj__tl-track"
            role="group"
            aria-label="时间线；水平拖动可聚焦事件"
            data-projection={sequence ? 'sequence' : 'duration'}
            data-panning={panning || undefined}
            onPointerDown={onPointerDown}
            onContextMenu={(event) => event.preventDefault()}
            onDoubleClick={(event) => {
              if (indexAt(event.target) !== null) return
              onRange(null)
              onFocus(null)
            }}
            onPointerMove={(event) => {
              pointer.current = { x: event.clientX, y: event.clientY }
              if (gestureRef.current) return
              setHover(fracAt(event.clientX))
              const idx = indexAt(event.target)
              if (idx !== hoveredIndex) {
                setHoveredIndex(idx)
                hideTip()
                const span = idx === null ? undefined : model.spans[idx]
                if (span) scheduleTip(pointer.current.x, pointer.current.y, spanTipText(span))
              } else if (idx !== null && tip) {
                followTip(event.clientX, event.clientY)
              }
            }}
            onPointerLeave={() => {
              if (gestureRef.current) return
              setHover(null)
              setHoveredIndex(null)
              hideTip()
            }}
          >
            {!model.hasTiming ? (
              <span className="agent-traj__tl-empty">无计时数据</span>
            ) : (
              <>
                <div className="agent-traj__tl-boundaries" style={domainVars} aria-hidden="true">
                  {model.turnBoundaries.map((at) => {
                    const f = layout.boundaryAt(at)
                    if (f < view.a || f > view.b) return null
                    return (
                      <span
                        key={at}
                        className="agent-traj__tl-boundary"
                        style={{ left: `${f * 100}%` }}
                      />
                    )
                  })}
                </div>

                <div className="agent-traj__tl-lanes" style={domainVars}>
                  {model.spans.map((span, index) => {
                    const pos = layout.positions[index]
                    if (!pos || pos.b < view.a || pos.a > view.b) return null
                    const inRange =
                      range === null
                        ? undefined
                        : pos.a <= Math.max(range.a, range.b) && pos.b >= Math.min(range.a, range.b)
                    return (
                      <Span
                        key={span.id}
                        span={span}
                        index={index}
                        left={pos.a}
                        right={pos.b}
                        ttftPct={
                          span.ttftEnd !== undefined && span.end > span.start
                            ? clamp((span.ttftEnd - span.start) / (span.end - span.start), 0, 1) *
                              100
                            : undefined
                        }
                        current={selected === span.id}
                        hovered={hoveredIndex === index}
                        dim={matches != null && !matches.has(span.id)}
                        inRange={inRange}
                      />
                    )
                  })}
                </div>

                {band ? (
                  <div
                    className="agent-traj__tl-sel"
                    data-dragging={dragging || undefined}
                    style={{
                      left: `${band.left * 100}%`,
                      width: `${(band.right - band.left) * 100}%`,
                    }}
                    aria-hidden="true"
                  />
                ) : null}

                {band ? (
                  <div
                    className="agent-traj__tl-edges"
                    style={{
                      left: `${band.left * 100}%`,
                      width: `${(band.right - band.left) * 100}%`,
                    }}
                    aria-hidden="true"
                  />
                ) : null}

                {hover !== null ? (
                  <div
                    className="agent-traj__tl-hover"
                    style={
                      {
                        '--hover-left': `${clamp(((hover - view.a) / width) * 100, 0, 100)}%`,
                      } as CSSProperties
                    }
                    aria-hidden="true"
                  />
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>

      <TimelineTip tip={tip} />
    </>
  )
}
