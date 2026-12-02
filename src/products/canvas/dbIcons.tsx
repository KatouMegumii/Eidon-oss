import {
  AlignCenter,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignHorizontalDistributeCenter,
  AlignLeft,
  AlignRight,
  AlignStartHorizontal,
  AlignVerticalDistributeCenter,
  ArrowDown,
  ArrowUp,
  Boxes,
  ChartArea,
  ChartColumn,
  ChartLine,
  ChartNoAxesCombined,
  ChartPie,
  Check,
  ChevronDown,
  Code,
  Columns3,
  Copy,
  Crosshair,
  Database,
  Download,
  Earth,
  Eye,
  EyeOff,
  FileText,
  Frame,
  Funnel,
  Gauge,
  GripVertical,
  Grid2x2,
  Grid2x2X,
  Grid3x3,
  Hand,
  HelpCircle,
  Image,
  Info,
  InspectionPanel,
  Layers,
  Layers2,
  LayoutDashboard,
  LayoutGrid,
  LayoutList,
  Link,
  ListChevronsDownUp,
  ListChevronsUpDown,
  Lock,
  LockOpen,
  Magnet,
  Maximize,
  Maximize2,
  Minus,
  Minimize2,
  MoreHorizontal,
  MousePointer2,
  Pencil,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  Rows3,
  Ruler,
  Save,
  Search,
  SeparatorHorizontal,
  SeparatorVertical,
  Settings,
  Sheet,
  SlidersHorizontal,
  Sigma,
  Sparkles,
  SquarePen,
  StretchHorizontal,
  StretchVertical,
  Trash2,
  TrendingUp,
  Type,
  Undo2,
  Upload,
  X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

/**
 * 工作台图标集：**按语义挑 lucide**（用户 2026-09-24：「icon 找 lucide 相同含义的」）。
 *
 * 上一版我把设计稿的 58 个手绘图标逐条搬过来，却渲染成 `class="db-icon"`，
 * 而移植过来的 CSS 全写在 `.icon` 上（`fill:none; stroke:currentColor; stroke-width:1.65`）——
 * 那些只有描边路径的图标于是既没 fill 也没 stroke，屏幕上**什么都没有**（工具栏整排消失、
 * 组件库那几个被默认 fill 填成实心块）。现在统一走 lucide，并把 `className="icon"` 交出去，
 * 让设计稿那套尺寸/线宽规则照常生效（lucide 的 width/height/stroke-width 是呈现属性，CSS 覆盖得住）。
 */
const ICONS = {
  layout: LayoutDashboard,
  database: Database,
  layers: Layers,
  'layers-2': Layers2,
  /* 图层树里「组合」那一枚跟着开合换：收起 = grid、展开 = list（用户 2026-11-09）。
     原来那枚 chevron 撤了，图标本身就是开关。 */
  'layout-grid': LayoutGrid,
  'layout-list': LayoutList,
  grip: GripVertical,
  help: HelpCircle,
  settings: Settings,
  save: Save,
  download: Download,
  chevron: ChevronDown,
  play: Play,
  undo: Undo2,
  redo: Redo2,
  cursor: MousePointer2,
  hand: Hand,
  plus: Plus,
  minus: Minus,
  copy: Copy,
  lock: Lock,
  unlock: LockOpen,
  grid: Grid3x3,
  /* 「组合」/「解除组合」：多选 / 组合面板标题行那两枚（用户 2026-11-10：
     "改成 grid-2x2，用来组合"、"改成 grid-2x2-x 这个 icon，用来解除组合"） */
  'grid-2x2': Grid2x2,
  'grid-2x2-x': Grid2x2X,
  frame: Frame,
  file: FileText,
  fit: Maximize,
  'maximize-2': Maximize2,
  'minimize-2': Minimize2,
  'list-chevrons-up-down': ListChevronsUpDown,
  'list-chevrons-down-up': ListChevronsDownUp,
  search: Search,
  sliders: SlidersHorizontal,
  boxes: Boxes,
  rows: Rows3,
  columns: Columns3,
  sigma: Sigma,
  sparkles: Sparkles,
  trending: TrendingUp,
  // 组件类型（2026-10-13 用户逐个点名 lucide 语义名：type / image /
  // separator-vertical / separator-horizontal / funnel / gauge / earth / chart-* / sheet）
  type: Type,
  image: Image,
  'separator-vertical': SeparatorVertical,
  'separator-horizontal': SeparatorHorizontal,
  funnel: Funnel,
  gauge: Gauge,
  earth: Earth,
  'chart-line': ChartLine,
  'chart-area': ChartArea,
  'chart-axes': ChartNoAxesCombined,
  'chart-column': ChartColumn,
  'chart-pie': ChartPie,
  sheet: Sheet,
  // 状态与动作
  check: Check,
  eye: Eye,
  eyeoff: EyeOff,
  trash: Trash2,
  close: X,
  info: Info,
  /* 「尺寸预设」那枚 icon only 触发器（用户 2026-11-10）*/
  'inspection-panel': InspectionPanel,
  edit: Pencil,
  'square-pen': SquarePen,
  arrowup: ArrowUp,
  arrowdown: ArrowDown,
  upload: Upload,
  code: Code,
  refresh: RefreshCw,
  link: Link,
  more: MoreHorizontal,
  magnet: Magnet,
  guides: Crosshair,
  ruler: Ruler,
  // 对齐与分布
  'align-left': AlignLeft,
  alignleft: AlignLeft,
  'align-center': AlignCenterVertical,
  'align-right': AlignRight,
  'align-top': AlignStartHorizontal,
  'align-middle': AlignCenterHorizontal,
  'align-bottom': AlignEndHorizontal,
  'align-text': AlignCenter,
  'distribute-h': AlignHorizontalDistributeCenter,
  'distribute-v': AlignVerticalDistributeCenter,
  'equal-w': StretchHorizontal,
  'equal-h': StretchVertical,
} satisfies Record<string, LucideIcon>

export type DbIconName = keyof typeof ICONS

export function DbIcon({
  name,
  size,
  strokeWidth,
  className,
}: {
  name: DbIconName | string
  /** 不传就走设计稿 CSS 里的尺寸（`.icon` 17px、组件库 27px…） */
  size?: number
  strokeWidth?: number
  className?: string
}) {
  const Icon = ICONS[name as DbIconName] ?? Frame
  return (
    <Icon
      className={`icon${className ? ` ${className}` : ''}`}
      size={size}
      strokeWidth={strokeWidth}
    />
  )
}
