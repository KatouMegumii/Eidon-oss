import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { Database, FileText, Folder } from 'lucide-react'
import { formatFileSize } from '../../../lib/format'
import { rafThrottle } from '../../../lib/rafThrottle'
import { getSourceRenderer, type LineageSource } from '../../../lib/connectorRegistry'
import type { DatasetSourceDetail, SourceKind } from '../../../lib/datasetApi'

/** A project that references this dataset (id for navigation). */
export interface LineageProject {
  id: string
  name: string
}

export interface LineageGraphHandle {
  zoomIn: () => void
  zoomOut: () => void
  fit: () => void
}

interface Props {
  sourceKind: SourceKind
  sourceDetail: DatasetSourceDetail | null
  datasetName: string
  versionNum: number | null
  projects: LineageProject[]
  onOpenProject?: (projectId: string) => void
  onZoomChange?: (pct: number) => void
}

const MIN_SCALE = 0.4
const MAX_SCALE = 3

function fmtModified(secs: string | null): string | null {
  if (!secs) return null
  const n = Number(secs)
  if (!isFinite(n) || n <= 0) return null
  return new Date(n * 1000).toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
}

function fmtDelimiter(d: string | null): string | null {
  if (!d) return null
  if (d === '\t') return 'Tab'
  if (d === ',') return '逗号'
  if (d === ';') return '分号'
  return d
}

/** Source 节点元数据（真实来源信息）：内核三种在这里，连接器来源查注册表。 */
function sourceInfo(kind: SourceKind, d: DatasetSourceDetail | null): LineageSource {
  if (kind === 'file') {
    const name = d?.file_name ?? '本地文件'
    const path = d?.file_path ?? null
    const metaParts = [
      d?.file_size_bytes != null ? formatFileSize(d.file_size_bytes) : null,
      fmtModified(d?.file_modified_at ?? null),
      d?.encoding ?? null,
      d?.sheet_name ? `工作表 ${d.sheet_name}` : null,
    ].filter((x): x is string => !!x)
    const tooltipLines = [
      `<b>${name}</b>`,
      path ? `<span style="font-family:var(--font-mono,monospace)">${path}</span>` : null,
      metaParts.length > 0 ? metaParts.join(' · ') : null,
    ].filter((x): x is string => !!x)
    return { name, meta: metaParts.join(' · ') || '本地文件', tooltip: tooltipLines.join('<br/>') }
  }
  if (kind === 'manual') {
    const preview = d?.paste_preview ?? ''
    const delimLabel = fmtDelimiter(d?.delimiter ?? null)
    const metaParts = [
      preview ? (preview.length > 28 ? `${preview.slice(0, 28)}…` : preview) : null,
      delimLabel ? `分隔符 ${delimLabel}` : null,
    ].filter((x): x is string => !!x)
    return {
      name: '粘贴数据',
      meta: metaParts.join(' · ') || '粘贴数据',
      tooltip: `<b>粘贴数据</b><br/>${preview}`,
    }
  }
  const connector = getSourceRenderer(kind)
  if (connector) return connector.lineage(d)
  return { name: '数据源', meta: d?.source_kind ?? '', tooltip: '' }
}

/**
 * 血缘图 — HTML/SVG 渲染（与设计草稿一致）：
 *   白底紧凑卡片 + 无箭头细线 + 边框中心连接点 + hover 整条链路高亮。
 * 交互：滚轮缩放（光标锚点）/ 拖拽平移 / 放大缩小 / 适应窗口 /
 * 点击项目跳转；tooltip 悬浮显示完整来源路径。
 */
export const DatasetLineage = forwardRef<LineageGraphHandle, Props>(function DatasetLineage(
  { sourceKind, sourceDetail, datasetName, versionNum, projects, onOpenProject, onZoomChange },
  ref,
) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const zoomRef = useRef(1)
  const panRef = useRef({ x: 0, y: 0 })
  const drag = useRef<{ startX: number; startY: number; ox: number; oy: number } | null>(null)

  const src = sourceInfo(sourceKind, sourceDetail)

  const applyTransform = (z: number, p: { x: number; y: number }) => {
    zoomRef.current = z
    panRef.current = p
    setZoom(z)
    setPan(p)
    onZoomChange?.(Math.round(z * 100))
  }

  /** 适应窗口：重置平移 + 缩放使全部节点可见。 */
  const fit = useCallback(() => {
    const vp = viewportRef.current
    const cv = canvasRef.current
    if (!vp || !cv) return
    const vw = vp.clientWidth
    const vh = vp.clientHeight
    const cw = cv.scrollWidth
    const ch = cv.scrollHeight
    if (cw <= 0 || ch <= 0) return
    const z = Math.min(vw / cw, vh / ch, 1)
    applyTransform(z, { x: (vw - cw * z) / 2, y: (vh - ch * z) / 2 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** 以容器中心为锚点缩放。 */
  const zoomAt = (factor: number) => {
    const vp = viewportRef.current
    if (!vp) return
    zoomAtPoint(factor, vp.clientWidth / 2, vp.clientHeight / 2)
  }

  /** 保持光标下内容点不动的缩放（标准 zoom-at-point）。 */
  const zoomAtPoint = (factor: number, cx: number, cy: number) => {
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, zoomRef.current * factor))
    if (next === zoomRef.current) return
    const { x, y } = panRef.current
    applyTransform(next, {
      x: cx - ((cx - x) * next) / zoomRef.current,
      y: cy - ((cy - y) * next) / zoomRef.current,
    })
  }

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => zoomAt(1.2),
      zoomOut: () => zoomAt(1 / 1.2),
      fit,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  // ── 初始 fit（首次挂载 + 数据变化）──
  useLayoutEffect(() => {
    fit()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKind, sourceDetail, datasetName, versionNum, projects.length])

  // ── 连线与端口点：按 DOM 实际位置计算 ──
  const layoutEdges = useCallback(() => {
    const cv = canvasRef.current
    if (!cv) return
    const cr = cv.getBoundingClientRect()
    const svg = cv.querySelector<SVGSVGElement>('.lineage__connectors')
    if (!svg) return
    const w = cr.width
    const h = cr.height
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`)
    svg.setAttribute('width', `${w}`)
    svg.setAttribute('height', `${h}`)

    const rectOf = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return {
        left: r.left - cr.left,
        right: r.right - cr.left,
        midY: (r.top + r.bottom) / 2 - cr.top,
      }
    }
    const srcRect = rectOf(cv.querySelector('.lineage-node--source'))
    const dsRect = rectOf(cv.querySelector('.lineage-node--dataset'))
    const projEls = Array.from(cv.querySelectorAll('.lineage-node--project'))
    const projRects = projEls.map(rectOf)

    const setPath = (id: string, d: string) => {
      const p = cv.querySelector<SVGPathElement>(`#${id}`)
      if (p) p.setAttribute('d', d)
    }
    const setPort = (id: string, x: number, y: number) => {
      const dot = cv.querySelector<HTMLElement>(`#${id}`)
      if (dot) dot.style.transform = `translate(${x - 4}px, ${y - 4}px)`
    }
    const hide = (id: string) => {
      const el = cv.querySelector<SVGPathElement | HTMLElement>(`#${id}`)
      if (el) {
        if (el.tagName === 'path') el.setAttribute('d', '')
        else el.style.visibility = 'hidden'
      }
    }
    const show = (id: string) => {
      const el = cv.querySelector<HTMLElement>(`#${id}`)
      if (el && el.tagName !== 'path') el.style.visibility = 'visible'
    }

    if (!srcRect || !dsRect) return
    // Source ──── Dataset
    setPath('edge-src-ds', `M${srcRect.right} ${srcRect.midY} H${dsRect.left}`)
    setPort('dot-src', srcRect.right, srcRect.midY)
    setPort('dot-ds-l', dsRect.left, dsRect.midY)
    show('dot-src')
    show('dot-ds-l')

    if (projRects.length === 0) {
      hide('edge-ds-fork')
      hide('dot-ds-r')
      projRects.forEach((_, i) => {
        hide(`edge-fork-p${i + 1}`)
        hide(`dot-p${i + 1}`)
      })
      return
    }
    // 公共主段 + 分支
    const x2 = dsRect.right
    const forkX = x2 + Math.min(56, (projRects[0]!.left - x2) / 2)
    setPath('edge-ds-fork', `M${x2} ${dsRect.midY} H${forkX}`)
    setPort('dot-ds-r', x2, dsRect.midY)
    show('dot-ds-r')
    projRects.forEach((p, i) => {
      const id = `edge-fork-p${i + 1}`
      setPath(id, `M${forkX} ${dsRect.midY} V${p!.midY} H${p!.left}`)
      setPort(`dot-p${i + 1}`, p!.left, p!.midY)
      show(`dot-p${i + 1}`)
    })
    for (let i = projRects.length; i < 4; i += 1) {
      hide(`edge-fork-p${i + 1}`)
      hide(`dot-p${i + 1}`)
    }
  }, [])

  useEffect(() => {
    layoutEdges()
    // layoutEdges 逐条量 DOM 再写 SVG 路径（强制同步布局）：resize 时压成每帧一次。
    const onResize = rafThrottle(layoutEdges)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      onResize.cancel()
    }
  }, [layoutEdges, projects.length])

  // ── 滚轮缩放（光标锚点）──
  useEffect(() => {
    const vp = viewportRef.current
    if (!vp) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = vp.getBoundingClientRect()
      const factor = Math.exp(-e.deltaY * 0.001)
      zoomAtPoint(factor, e.clientX - rect.left, e.clientY - rect.top)
    }
    vp.addEventListener('wheel', onWheel, { passive: false })
    return () => vp.removeEventListener('wheel', onWheel)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.lineage-node')) return
    drag.current = {
      startX: e.clientX,
      startY: e.clientY,
      ox: panRef.current.x,
      oy: panRef.current.y,
    }
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current) return
    applyTransform(zoomRef.current, {
      x: drag.current.ox + (e.clientX - drag.current.startX),
      y: drag.current.oy + (e.clientY - drag.current.startY),
    })
  }
  const onPointerUp = () => {
    drag.current = null
  }

  // ── Tooltip：完整来源路径 ──
  const positionTip = (e: React.MouseEvent) => {
    const tip = tipRef.current
    const rect = viewportRef.current?.getBoundingClientRect()
    if (!tip || !rect) return
    const x = e.clientX - rect.left + 14
    const y = e.clientY - rect.top + 14
    tip.style.left = `${Math.min(x, rect.width - 200)}px`
    tip.style.top = `${Math.min(y, rect.height - 44)}px`
  }
  const showTip = (html: string, e: React.MouseEvent) => {
    const tip = tipRef.current
    if (!tip) return
    tip.innerHTML = html
    tip.classList.add('on')
    positionTip(e)
  }
  const hideTip = () => tipRef.current?.classList.remove('on')

  // ── Hover 高亮：源/数据集只高亮自身块；项目高亮整条链路（连线+块）──
  const highlightPath = (hover: HTMLElement | null) => {
    const cv = canvasRef.current
    if (!cv) return
    const nodes = Array.from(cv.querySelectorAll<HTMLElement>('.lineage-node'))
    const edges = Array.from(cv.querySelectorAll<SVGPathElement>('.lineage-connector'))
    const ports = Array.from(cv.querySelectorAll<HTMLElement>('.lineage-port'))
    const projEls = Array.from(cv.querySelectorAll('.lineage-node--project'))

    if (!hover) {
      nodes.forEach((n) =>
        n.classList.remove('lineage-node--selected', 'lineage-node--link', 'lineage-node--dim'),
      )
      edges.forEach((e) => e.classList.remove('hl', 'dim'))
      ports.forEach((p) => p.classList.remove('hl'))
      return
    }

    const isProject = hover.classList.contains('lineage-node--project')
    const linkEdgeIds = new Set<string>()
    if (isProject) {
      const idx = projEls.indexOf(hover)
      linkEdgeIds.add('edge-src-ds')
      linkEdgeIds.add('edge-ds-fork')
      if (idx >= 0) linkEdgeIds.add(`edge-fork-p${idx + 1}`)
    }

    nodes.forEach((n) => {
      n.classList.remove('lineage-node--selected', 'lineage-node--link', 'lineage-node--dim')
      if (n === hover) {
        // 焦点块：accent 边框 + focus ring
        n.classList.add('lineage-node--selected')
      } else if (isProject && n.classList.contains('lineage-node--project')) {
        // 项目的其他分支 → 淡化
        n.classList.add('lineage-node--dim')
      } else if (isProject) {
        // 项目链路：源文件 + 数据集块轻高亮
        n.classList.add('lineage-node--link')
      } else {
        // 源/数据集 hover：只高亮自身块，其余淡化（连线不参与）
        n.classList.add('lineage-node--dim')
      }
    })
    edges.forEach((e) => {
      e.classList.remove('hl', 'dim')
      if (!isProject) return
      if (linkEdgeIds.has(e.id)) e.classList.add('hl')
      else e.classList.add('dim')
    })
    ports.forEach((p) => {
      p.classList.remove('hl')
      if (!isProject) return
      const isSrcDs = linkEdgeIds.has('edge-src-ds') && (p.id === 'dot-src' || p.id === 'dot-ds-l')
      const isFork = linkEdgeIds.has('edge-ds-fork') && p.id === 'dot-ds-r'
      const isBranch = p.id === `dot-p${projEls.indexOf(hover) + 1}`
      if (isSrcDs || isFork || isBranch) p.classList.add('hl')
    })
  }

  return (
    <div className="lineage">
      <div
        className="lineage__viewport"
        ref={viewportRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div
          className="lineage__canvas"
          ref={canvasRef}
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
        >
          {/* Source 列 */}
          <div className="lineage__stage">
            <div
              className="lineage-node lineage-node--source"
              onMouseEnter={(e) => {
                highlightPath(e.currentTarget)
                showTip(src.tooltip, e)
              }}
              onMouseMove={positionTip}
              onMouseLeave={() => {
                highlightPath(null)
                hideTip()
              }}
            >
              <span className="lineage-node__icon lineage-node__icon--source">
                <FileText size={14} strokeWidth={1.7} />
              </span>
              <span className="lineage-node__body">
                <span className="lineage-node__name">{src.name}</span>
                <span className="lineage-node__meta">{src.meta}</span>
              </span>
            </div>
          </div>

          {/* Dataset 列 */}
          <div className="lineage__stage">
            <div
              className="lineage-node lineage-node--dataset"
              onMouseEnter={(e) => {
                highlightPath(e.currentTarget)
                hideTip()
              }}
              onMouseLeave={() => highlightPath(null)}
            >
              <span className="lineage-node__icon lineage-node__icon--dataset">
                <Database size={14} strokeWidth={1.7} />
              </span>
              <span className="lineage-node__body">
                <span className="lineage-node__name">{datasetName}</span>
                <span className="lineage-node__meta">
                  数据集{versionNum != null ? ` · v${versionNum}` : ''}
                </span>
              </span>
            </div>
          </div>

          {/* Projects 列 */}
          <div className="lineage__stage">
            {projects.length === 0 ? (
              <div className="lineage-node lineage-node--empty">
                <span className="lineage-node__icon">
                  <Folder size={14} strokeWidth={1.7} />
                </span>
                <span className="lineage-node__body">
                  <span className="lineage-node__name">暂无项目引用</span>
                  <span className="lineage-node__meta">尚未被任何项目使用</span>
                </span>
              </div>
            ) : (
              projects.map((p) => (
                <div
                  key={p.id}
                  className="lineage-node lineage-node--project"
                  onClick={() => onOpenProject?.(p.id)}
                  onMouseEnter={(e) => {
                    highlightPath(e.currentTarget)
                    hideTip()
                  }}
                  onMouseLeave={() => highlightPath(null)}
                >
                  <span className="lineage-node__icon lineage-node__icon--project">
                    <Folder size={14} strokeWidth={1.7} />
                  </span>
                  <span className="lineage-node__body">
                    <span className="lineage-node__name">{p.name}</span>
                    <span className="lineage-node__meta">引用项目</span>
                  </span>
                  <span className="lineage-node__nav">›</span>
                </div>
              ))
            )}
          </div>

          {/* 连线层 */}
          <svg className="lineage__connectors">
            <path id="edge-src-ds" className="lineage-connector" d="" />
            <path id="edge-ds-fork" className="lineage-connector" d="" />
            {Array.from({ length: 4 }).map((_, i) => (
              <path key={i} id={`edge-fork-p${i + 1}`} className="lineage-connector" d="" />
            ))}
          </svg>

          {/* 端口点层 */}
          <span id="dot-src" className="lineage-port" />
          <span id="dot-ds-l" className="lineage-port" />
          <span id="dot-ds-r" className="lineage-port" />
          {Array.from({ length: 4 }).map((_, i) => (
            <span key={i} id={`dot-p${i + 1}`} className="lineage-port" />
          ))}
        </div>

        {/* Tooltip */}
        <div className="lineage-tooltip" ref={tipRef} />
      </div>
    </div>
  )
})
