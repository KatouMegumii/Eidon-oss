import type {
  AnalysisProps,
  ChartMark,
  DividerDir,
  NodeKind,
  NodeProps,
  PageNode,
  PageSettings,
} from '../pageLayoutApi'
import { DEFAULT_CHART_STYLE } from '../pageLayoutApi'
import { boundNode, chooseFreePosition } from './canvas'

/**
 * 页面组件的纯逻辑：默认尺寸 / 新建（找空位）/ 复制 / 标签 / 图标。
 * 都是纯函数（不碰 DOM、不碰 store），所以好测，也能被撤销栈直接拿去做快照。
 */

/** 新建组件时的默认尺寸（像素）。设计稿里每种组件都有自己的一套初值。
 *  组合的尺寸是**算出来的**（成员并集），这里给一个初值只为满足类型。 */
export const DEFAULT_SIZE: Record<NodeKind, { w: number; h: number }> = {
  text: { w: 500, h: 64 },
  image: { w: 360, h: 240 },
  divider: { w: 600, h: 24 },
  group: { w: 100, h: 48 },
  // 图表默认铺满一栏（600×340）：条形/折线在这个尺寸里才读得出刻度与标签。
  analysis: { w: 600, h: 340 },
}

/**
 * 默认尺寸按**方向**取（2026-10-13 用户把分割线拆成纵向 / 横向两条）：
 * 纵向那条要是 600×24 落地，框横着、线却在中间竖着 —— 所以它默认 24×600。
 */
export function defaultSize(kind: NodeKind, dir?: DividerDir): { w: number; h: number } {
  if (kind === 'divider') return dir === 'v' ? { w: 24, h: 600 } : { w: 600, h: 24 }
  return DEFAULT_SIZE[kind]
}

export function defaultProps(
  kind: NodeKind,
  dir: DividerDir = 'h',
  mark: ChartMark = 'bar',
): NodeProps {
  switch (kind) {
    case 'text':
      return { text: '新的分析标题', size: 24, weight: 600, color: '#1d2532', align: 'left' }
    case 'image':
      // src 空串 = 还没选图片（界面提示去选，不塞一张假图）
      return { src: '', fit: 'fill', radius: 6 }
    case 'divider':
      return { color: '#e5e8ee', thickness: 2, dir }
    case 'group':
      // 组合没有自己的属性（名字在节点那一格 `name` 上）
      return {} as NodeProps
    case 'analysis':
      // 还没绑数据集：空 dataset_id 让画布显示"去右栏选数据集"，而不是画一张假图。
      return {
        dataset_id: '',
        version_id: null,
        mark,
        // 通道是数组：行 / 列（维度）与值（指标）都能放多个（2026-11-20）
        rows: [],
        cols: [],
        values: [],
        limit: 10,
        style: DEFAULT_CHART_STYLE,
      } satisfies AnalysisProps as NodeProps
  }
}

/**
 * 新建组件的默认名字：**类型 + 序号**，从 1 开始（用户 2026-10-13："用类型+n 命名，
 * 从 文本1 这样开始"）。
 *
 * 序号取**同类里最小的空号**（不是"个数 + 1"）：删掉"文本2"之后再新建，还是补回
 * "文本2" —— 跟 Figma 一个口径，也不会出现两个"文本1"。
 */
export function defaultName(kind: NodeKind, existing: PageNode[], dir: DividerDir = 'h'): string {
  const base = kindBaseLabel(kind, dir)
  const used = new Set(
    existing
      .filter((n) => n.kind === kind)
      .map((n) => (n.name ?? '').trim())
      .filter(Boolean),
  )
  for (let i = 1; i < 10000; i += 1) {
    if (!used.has(`${base}${i}`)) return `${base}${i}`
  }
  return `${base}${existing.length + 1}`
}

export function newNodeId(): string {
  // crypto.randomUUID 在 Tauri 的 WebView 里有；退化分支只为单测/老环境。
  const c = globalThis.crypto as Crypto | undefined
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  return `n-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`
}

function emptyNode(
  id: string,
  kind: NodeKind,
  props: NodeProps,
  name: string,
  groupId?: string | null,
): PageNode {
  return {
    id,
    kind,
    props,
    name,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    hidden: false,
    locked: false,
    group_id: groupId ?? null,
  }
}

/**
 * 新建一枚组件：**落在第一个不与已有组件重叠的位置**（设计稿 `chooseFreePosition`），
 * 然后把画布撑到刚好装下它（+ 一圈页边距）。
 *
 * `init.dir` 给分割线（纵向 / 横向两条是同一个 `kind`，差别只在方向）。
 *
 * 2026-10-10：网格布局那一套收掉之后，这里只剩自由画布一条路（`bottomOf` 也就没人用了）。
 */
export function makeNode(
  kind: NodeKind,
  page: PageSettings,
  existing: PageNode[],
  init: { dir?: DividerDir; mark?: ChartMark } = {},
): { node: PageNode; nodes: PageNode[]; height: number } {
  const size = defaultSize(kind, init.dir)
  // 内容安全区 = 左右边距之间（四边独立，迁移 040）
  const w = Math.min(size.w, page.width - page.marginLeft - page.marginRight)
  const h = Math.min(size.h, page.height - page.marginTop - page.marginBottom)
  const raw = emptyNode(
    newNodeId(),
    kind,
    defaultProps(kind, init.dir, init.mark),
    defaultName(kind, existing, init.dir),
  )
  // **先夹进画布再找空位**：`boundNode` 有最小尺寸（100×48），分割线那根细边会被它抬起来 ——
  // 按 24 宽找的位置落到 100 宽时可能压住邻居。
  const probe = boundNode(page, { ...raw, w, h })
  const pos = chooseFreePosition(page, existing, probe.w, probe.h)
  const node = boundNode(page, { ...probe, ...pos })
  return {
    node,
    nodes: [...existing, node],
    height: Math.max(page.height, node.y + node.h + page.marginBottom),
  }
}

/** 分割线的方向（老数据可能没写 dir → 当横向）。 */
function dividerDir(n: PageNode): DividerDir {
  return (n.props as { dir?: DividerDir }).dir === 'v' ? 'v' : 'h'
}

/** 类型的中文名（默认名字的前半截 + 画布角标）。 */
export function kindBaseLabel(kind: NodeKind, dir: DividerDir = 'h'): string {
  if (kind === 'text') return '文本'
  if (kind === 'image') return '图片'
  if (kind === 'group') return '组合'
  if (kind === 'analysis') return '图表'
  return dir === 'v' ? '纵向分隔线' : '横向分隔线'
}

/** 组件**类型**的名字（画布角标用：文本组件出"文本"两个字，不出它的内容）。 */
export function nodeTypeLabel(n: PageNode): string {
  return kindBaseLabel(n.kind, dividerDir(n))
}

/**
 * 组件在界面上的图标（lucide 语义名，见 `components/page/dbIcons.tsx`）：
 * 2026-10-13 用户点名 —— 文本 `type`、图片 `image`、纵向/横向分割线
 * `separator-vertical` / `separator-horizontal`；组合用 `layers-2`（用户 2026-10-13 点名）。
 */
export function nodeIcon(n: PageNode): string {
  if (n.kind === 'text') return 'type'
  if (n.kind === 'image') return 'image'
  if (n.kind === 'group') return 'layers-2'
  // 图表按画法给自己那枚图标（条形 / 折线 / 饼 / 表），图层树里一眼能分辨
  if (n.kind === 'analysis') {
    const mark = (n.props as { mark?: string }).mark
    if (mark === 'line' || mark === 'area') return 'chart-line'
    if (mark === 'pie') return 'chart-pie'
    if (mark === 'table') return 'sheet'
    return 'chart-column'
  }
  return dividerDir(n) === 'v' ? 'separator-vertical' : 'separator-horizontal'
}

/**
 * 组件在界面上的名字（图层树、右栏标题、选中提示、无障碍标签都用它）。
 *
 * 顺序：**存下来的名字优先**（新建时就是 `类型N`，也能点着改）；老数据没有名字
 * （迁移 039 之前）才兜底 —— 文本出内容第一行，其余出类型名。
 */
export function nodeLabel(n: PageNode): string {
  const named = (n.name ?? '').trim()
  if (named) return named
  if (n.kind === 'text') {
    const p = n.props as { text: string }
    const first = (p.text || '').split('\n')[0].trim()
    return first ? first.slice(0, 20) : '文本'
  }
  return nodeTypeLabel(n)
}

/** 复制（⌘D）：偏移 24/24（设计稿就是这个数），越界就夹回画布内、并解锁。
 *  名字重新取一个（复制出来的不该跟原件同名）。 */
export function duplicateNode(
  n: PageNode,
  page: PageSettings,
  existing: PageNode[],
): { node: PageNode; nodes: PageNode[]; height: number } {
  const copy = boundNode(page, {
    ...n,
    id: newNodeId(),
    props: { ...n.props },
    name: defaultName(n.kind, existing, (n.props as { dir?: DividerDir }).dir ?? 'h'),
    x: n.x + 24,
    y: n.y + 24,
    locked: false,
    hidden: false,
  })
  return {
    node: copy,
    nodes: [...existing, copy],
    height: Math.max(page.height, copy.y + copy.h + page.margin),
  }
}
