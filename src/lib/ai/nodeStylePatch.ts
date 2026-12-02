/**
 * 组件**样式属性**的补丁（2026-11-20 续 agent 工具面）。
 *
 * 从 `canvasPatch` 拆出来：组件属性每一类都有自己的值域（字号 / 字重 / 颜色 / 圆角 /
 * 粗细 / 方向），跟"移动 / 删除"不是一件事。
 *
 * 口径与后端 `domain::page_layout::normalize_props` 同一套：多一个键、越一个范围，
 * 保存时整页会被拒 —— 所以这里先挡，并把中文原因交给模型。图表属性不在这里
 * （它是一份 `ChartNodeSpec`，走 `create_chart` / `update_chart`）。
 */
import type { DividerDir, ImageFit, NodeKind, PageNode, TextAlign } from '../pageLayoutApi'

/** 文本 / 图片 / 分割线能改的属性（组合没有属性，图表走图表工具）。 */
export interface NodeStylePatch {
  text?: string
  size?: number
  weight?: number
  color?: string
  align?: TextAlign
  fit?: ImageFit
  radius?: number
  thickness?: number
  dir?: DividerDir
}

const TEXTS = ['left', 'center', 'right'] as const
const FITS = ['fill', 'contain'] as const
const DIRS = ['h', 'v'] as const
const WEIGHTS = [400, 500, 600, 700]
const HEX = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/
/** 与后端 `NODE_FILL_MAX` 同数。 */
export const MAX_FILL_CHARS = 512

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function fail(message: string): never {
  throw new Error(message)
}

const intIn = (value: unknown, lo: number, hi: number, label: string): number => {
  if (typeof value !== 'number' || !Number.isInteger(value)) fail(`${label}必须是整数`)
  if (value < lo || value > hi) fail(`${label}必须在 ${lo}–${hi} 之间`)
  return value
}

/**
 * 解析样式补丁（只认这一种组件真的有的键）。
 *
 * 先看**组件类型**再看键：给图片传 `size` 是模型弄错了类型，报错比默默忽略有用。
 */
export function parseNodeStyle(raw: unknown, kind: NodeKind): NodeStylePatch {
  if (!isRecord(raw)) fail('style 必须是一个对象')
  const out: NodeStylePatch = {}
  for (const [key, value] of Object.entries(raw)) {
    switch (key) {
      case 'text':
        if (kind !== 'text') fail('只有文本组件有 text')
        if (typeof value !== 'string') fail('text 必须是字符串')
        if ([...value].length > 2000) fail('文本最多 2000 个字')
        out.text = value
        break
      case 'size':
        if (kind !== 'text') fail('只有文本组件有字号')
        out.size = intIn(value, 8, 200, '字号')
        break
      case 'weight':
        if (kind !== 'text') fail('只有文本组件有字重')
        if (typeof value !== 'number' || !WEIGHTS.includes(value)) {
          fail('字重只能是 400 / 500 / 600 / 700')
        }
        out.weight = value
        break
      case 'color':
        if (kind !== 'text' && kind !== 'divider') fail('只有文本和分割线有颜色')
        if (typeof value !== 'string' || !HEX.test(value)) {
          fail('颜色要写成 #rgb / #rrggbb / #rrggbbaa')
        }
        out.color = value
        break
      case 'align':
        if (kind !== 'text') fail('只有文本组件有对齐')
        if (typeof value !== 'string' || !(TEXTS as readonly string[]).includes(value)) {
          fail('对齐只能是 left / center / right')
        }
        out.align = value as TextAlign
        break
      case 'fit':
        if (kind !== 'image') fail('只有图片有 fit')
        if (typeof value !== 'string' || !(FITS as readonly string[]).includes(value)) {
          fail('fit 只能是 fill / contain')
        }
        out.fit = value as ImageFit
        break
      case 'radius':
        if (kind !== 'image') fail('只有图片有圆角')
        out.radius = intIn(value, 0, 200, '圆角')
        break
      case 'thickness':
        if (kind !== 'divider') fail('只有分割线有粗细')
        out.thickness = intIn(value, 1, 24, '粗细')
        break
      case 'dir':
        if (kind !== 'divider') fail('只有分割线有方向')
        if (typeof value !== 'string' || !(DIRS as readonly string[]).includes(value)) {
          fail('分割线方向只能是 h / v')
        }
        out.dir = value as DividerDir
        break
      default:
        fail(`不认识的组件属性「${key}」`)
    }
  }
  if (Object.keys(out).length === 0) fail('style 里没有任何属性')
  return out
}

/** 画布/组件**填充**：`#rrggbbaa` / `transparent` / `linear-gradient(…)`，空串 = 清除。 */
export function parseFill(raw: unknown): string | null {
  if (raw === null) return null
  if (typeof raw !== 'string') fail('fill 必须是字符串或 null')
  const value = raw.trim()
  if (value === '') return null
  if ([...value].length > MAX_FILL_CHARS) fail(`填充最多 ${MAX_FILL_CHARS} 个字符`)
  if (![...value].every((c) => /[#(),.% -]/.test(c) || /[A-Za-z0-9]/.test(c))) {
    fail('填充里含有非法字符')
  }
  return value
}

/** 把样式盖到现有 props 上，返回新的 props（图表组件不该走到这里）。 */
export function applyNodeStyle(node: PageNode, patch: NodeStylePatch): PageNode['props'] {
  const current = node.props as unknown as Record<string, unknown>
  return { ...current, ...patch } as PageNode['props']
}

/** 一句人话（确认卡）：只念改了的属性，用界面上的说法。 */
export function describeNodeStyle(patch: NodeStylePatch, fill?: string | null): string {
  const parts: string[] = []
  if (patch.text !== undefined)
    parts.push(`文字「${patch.text.slice(0, 20)}${patch.text.length > 20 ? '…' : ''}」`)
  if (patch.size !== undefined) parts.push(`字号 ${patch.size}`)
  if (patch.weight !== undefined) parts.push(`字重 ${patch.weight}`)
  if (patch.color !== undefined) parts.push(`颜色 ${patch.color}`)
  if (patch.align !== undefined) parts.push(`对齐 ${patch.align}`)
  if (patch.fit !== undefined) parts.push(patch.fit === 'fill' ? '铺满' : '完整显示')
  if (patch.radius !== undefined) parts.push(`圆角 ${patch.radius}`)
  if (patch.thickness !== undefined) parts.push(`粗细 ${patch.thickness}`)
  if (patch.dir !== undefined) parts.push(patch.dir === 'v' ? '竖线' : '横线')
  if (fill !== undefined) parts.push(fill === null ? '去掉填充' : `填充 ${fill}`)
  return parts.join(' · ')
}
