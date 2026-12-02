/**
 * 页面设置工具（2026-11-20 续 agent 工具面）。
 *
 * 「编辑页面」在用户嘴里常常是"这一页的具体设置"：多大、什么背景、自由画布还是网格、
 * 网格怎么画、边距 / 列距 / 行高、要不要吸附与参考线。这些不是组件，是整页的状态，
 * 所以不走 `apply_canvas_patch`（它只管组件），而是这一枚工具。
 *
 * 三条口径：
 * 1. **走编辑器的同一条路**：`applyNodes(nodes, settings)` → `commitEdit`，
 *    于是整页设置跟组件改动落在**同一条撤销栈**上；
 * 2. **画布改小要跟着夹**：组件与用户参考线都用编辑器用的那两个纯函数
 *    （`boundNodes` / `boundGuides`）夹回页面内，否则保存时后端会整页拒掉；
 * 3. **网格 ⇄ 吸附的联动**由 `withGridSnap` 统一走一遍 —— 与工具栏、右栏同一条不变式。
 */
import { Type } from 'typebox'
import { getPageBridge } from '../bridges'
import { boundNodes, withGridSnap } from '../pageEditor/canvas'
import { boundGuides } from '../pageEditor/userGuides'
import type { PageSettings } from '../pageLayoutApi'
import type { CanvasChange } from '../../contracts/canvas'
import type { EidonTool } from './tools'

/** 与 Rust `domain::page` 的范围同一套（后端仍然会再校验一次）。 */
export const PAGE_LIMITS = {
  width: [320, 8000],
  height: [320, 8000],
  gridSize: [2, 200],
  columns: [2, 24],
  margin: [0, 240],
  gutter: [0, 96],
  rowHeight: [8, 200],
} as const

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function fail(message: string): never {
  throw new Error(message)
}

const HEX = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/
const GRADIENT = /^(linear|radial)-gradient\([#A-Za-z0-9(),.% -]*\)$/

/** 画布背景：与 Rust `PageBackground::parse` 同一条口径（含渐变的白名单）。 */
export function parseBackground(raw: unknown): PageSettings['background'] {
  if (typeof raw !== 'string') fail('background 必须是字符串')
  const value = raw.trim()
  if (value === 'white' || value === 'transparent') return value
  if (HEX.test(value)) return value.toLowerCase() as PageSettings['background']
  if (value.length <= 512 && GRADIENT.test(value)) {
    return value as PageSettings['background']
  }
  fail(
    'background 只能是 white / transparent / #rrggbb（可带透明度）或 linear-gradient(…) / radial-gradient(…)',
  )
}

function parseNumber(key: string, raw: unknown, range: readonly [number, number]): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || !Number.isInteger(raw)) {
    fail(`${key} 必须是整数`)
  }
  if (raw < range[0] || raw > range[1]) fail(`${key} 必须在 ${range[0]}–${range[1]} 之间`)
  return raw
}

/**
 * 解析页面设置补丁（只认这一页设置里真的有的键）。
 *
 * 不接受 `margin`（四边独立的那四个才是现行口径），也不接受 `user_guides`：
 * 参考线是页面内容，加 / 删一条要能指代具体那一条，不适合塞进"设置"。
 */
export function parsePageSettingsPatch(raw: unknown): Partial<PageSettings> {
  if (!isRecord(raw)) fail('页面设置补丁必须是一个对象')
  const out: Partial<PageSettings> = {}
  let count = 0

  for (const [key, value] of Object.entries(raw)) {
    switch (key) {
      case 'background':
        out.background = parseBackground(value)
        break
      case 'width':
        out.width = parseNumber('width', value, PAGE_LIMITS.width)
        break
      case 'height':
        out.height = parseNumber('height', value, PAGE_LIMITS.height)
        break
      case 'layout':
        if (value !== 'free' && value !== 'grid') fail('layout 只能是 free / grid')
        out.layout = value
        break
      case 'grid_visible':
      case 'snap':
      case 'guides':
      case 'rulers': {
        if (typeof value !== 'boolean') fail(`${key} 必须是布尔`)
        const camel = {
          grid_visible: 'gridVisible',
          snap: 'snap',
          guides: 'guides',
          rulers: 'rulers',
        } as const
        out[camel[key] as 'gridVisible' | 'snap' | 'guides' | 'rulers'] = value
        break
      }
      case 'grid_style':
        if (value !== 'dots' && value !== 'lines') fail('grid_style 只能是 dots / lines')
        out.gridStyle = value
        break
      case 'grid_size':
        out.gridSize = parseNumber('grid_size', value, PAGE_LIMITS.gridSize)
        break
      case 'columns':
        out.columns = parseNumber('columns', value, PAGE_LIMITS.columns)
        break
      case 'margin_top':
        out.marginTop = parseNumber('margin_top', value, PAGE_LIMITS.margin)
        break
      case 'margin_right':
        out.marginRight = parseNumber('margin_right', value, PAGE_LIMITS.margin)
        break
      case 'margin_bottom':
        out.marginBottom = parseNumber('margin_bottom', value, PAGE_LIMITS.margin)
        break
      case 'margin_left':
        out.marginLeft = parseNumber('margin_left', value, PAGE_LIMITS.margin)
        break
      case 'gutter':
        out.gutter = parseNumber('gutter', value, PAGE_LIMITS.gutter)
        break
      case 'row_height':
        out.rowHeight = parseNumber('row_height', value, PAGE_LIMITS.rowHeight)
        break
      default:
        fail(`不认识的页面设置「${key}」`)
    }
    count += 1
  }
  if (count === 0) fail('没有要改的页面设置')
  return out
}

const BACKGROUND_LABEL = (bg: PageSettings['background']): string =>
  bg === 'white' ? '白色' : bg === 'transparent' ? '透明' : String(bg)

/** 人话：改了什么（确认卡与结果共用）。 */
export function describePageSettings(patch: Partial<PageSettings>): string {
  const parts: string[] = []
  if (patch.width !== undefined || patch.height !== undefined) {
    parts.push(`尺寸 ${patch.width ?? '—'}×${patch.height ?? '—'}`)
  }
  if (patch.background !== undefined) parts.push(`背景 ${BACKGROUND_LABEL(patch.background)}`)
  if (patch.layout !== undefined) parts.push(patch.layout === 'grid' ? '网格布局' : '自由画布')
  if (patch.gridVisible !== undefined) parts.push(`网格 ${patch.gridVisible ? '显示' : '隐藏'}`)
  if (patch.gridStyle !== undefined)
    parts.push(`网格画法 ${patch.gridStyle === 'dots' ? '点阵' : '细线'}`)
  if (patch.gridSize !== undefined) parts.push(`网格步长 ${patch.gridSize}px`)
  if (patch.columns !== undefined) parts.push(`${patch.columns} 列`)
  if (patch.gutter !== undefined) parts.push(`列间距 ${patch.gutter}px`)
  if (patch.rowHeight !== undefined) parts.push(`行高 ${patch.rowHeight}px`)
  const margins = [patch.marginTop, patch.marginRight, patch.marginBottom, patch.marginLeft]
  if (margins.some((m) => m !== undefined)) {
    parts.push(`页边距 ${margins.map((m) => m ?? '—').join(' / ')}`)
  }
  if (patch.snap !== undefined) parts.push(`吸附 ${patch.snap ? '开' : '关'}`)
  if (patch.guides !== undefined) parts.push(`智能参考线 ${patch.guides ? '开' : '关'}`)
  if (patch.rulers !== undefined) parts.push(`标尺 ${patch.rulers ? '开' : '关'}`)
  return parts.join(' · ')
}

const params = Type.Object({
  width: Type.Optional(Type.Integer({ minimum: 320, maximum: 8000, description: '画布宽（px）' })),
  height: Type.Optional(Type.Integer({ minimum: 320, maximum: 8000, description: '画布高（px）' })),
  background: Type.Optional(
    Type.String({
      description:
        '画布背景：white / transparent / #rrggbb（可带透明度）/ linear-gradient(…) / radial-gradient(…)',
    }),
  ),
  layout: Type.Optional(
    Type.String({ description: '摆放模式：free（自由画布）/ grid（网格布局）' }),
  ),
  grid_visible: Type.Optional(Type.Boolean({ description: '是否显示网格（关掉会同时关掉吸附）' })),
  grid_style: Type.Optional(Type.String({ description: '网格画法：dots（点阵）/ lines（细线）' })),
  grid_size: Type.Optional(
    Type.Integer({ minimum: 2, maximum: 200, description: '网格步长（px）' }),
  ),
  columns: Type.Optional(Type.Integer({ minimum: 2, maximum: 24, description: '网格列数' })),
  gutter: Type.Optional(Type.Integer({ minimum: 0, maximum: 96, description: '列间距（px）' })),
  row_height: Type.Optional(Type.Integer({ minimum: 8, maximum: 200, description: '行高（px）' })),
  margin_top: Type.Optional(
    Type.Integer({ minimum: 0, maximum: 240, description: '上边距（px）' }),
  ),
  margin_right: Type.Optional(
    Type.Integer({ minimum: 0, maximum: 240, description: '右边距（px）' }),
  ),
  margin_bottom: Type.Optional(
    Type.Integer({ minimum: 0, maximum: 240, description: '下边距（px）' }),
  ),
  margin_left: Type.Optional(
    Type.Integer({ minimum: 0, maximum: 240, description: '左边距（px）' }),
  ),
  snap: Type.Optional(Type.Boolean({ description: '是否吸附' })),
  guides: Type.Optional(Type.Boolean({ description: '智能参考线（拖动时的临时对齐提示）' })),
  rulers: Type.Optional(Type.Boolean({ description: '是否显示标尺' })),
})

export interface PageSettingsResult {
  page_id: string
  page_name: string
  applied: string
  /** 画布改小后有多少枚组件被夹回页面内（如实说，别让用户以为位置自己跑了）。 */
  clamped_nodes: number
  settings: {
    width: number
    height: number
    background: string
    layout: string
    grid_visible: boolean
    grid_style: string
    grid_size: number
    columns: number
    gutter: number
    row_height: number
    margin_top: number
    margin_right: number
    margin_bottom: number
    margin_left: number
    snap: boolean
    guides: boolean
    rulers: boolean
  }
}

export const updatePageSettingsTool: EidonTool<typeof params, PageSettingsResult> = {
  name: 'update_page_settings',
  label: '编辑页面设置',
  description:
    '改**当前打开的页面**的整页设置：尺寸、背景（含透明 / 渐变）、自由画布或网格布局、' +
    '网格画法 / 步长 / 列数、四边页边距、列间距、行高，以及吸附 / 智能参考线 / 标尺开关。' +
    '只写要改的那几项。画布改小的时候，超出边界的组件与参考线会被夹回页面内（会如实报几枚）。' +
    '组件的位置 / 尺寸 / 增删用 apply_canvas_patch；图表配置用 create_chart / update_chart。',
  parameters: params,
  permission: 'ask',
  preview: (args) => {
    try {
      const patch = parsePageSettingsPatch(args ?? {})
      const bridge = getPageBridge()
      if (!bridge) return { text: `改页面设置：${describePageSettings(patch)}` }
      const layout = bridge.getLayout()
      const effective = withGridSnap(layout.page, patch)
      const nextPage = { ...layout.page, ...effective }
      const nodes = boundNodes(nextPage, layout.nodes)
      const changes: CanvasChange[] = layout.nodes.flatMap((node, i) => {
        const after = nodes[i]
        if (!after) return []
        if (after.x === node.x && after.y === node.y && after.w === node.w && after.h === node.h) {
          return []
        }
        return [
          {
            id: node.id,
            kind: 'update' as const,
            rect: { x: after.x, y: after.y, w: after.w, h: after.h },
            label: node.name ?? node.id,
          },
        ]
      })
      return {
        text: `改页面设置：${describePageSettings(effective)}`,
        ...(changes.length > 0 ? { canvas: { pageId: layout.page.id, changes } } : {}),
      }
    } catch (err) {
      return { text: err instanceof Error ? err.message : '（无法预览这次改动）' }
    }
  },
  execute: async (_toolCallId, args) => {
    const bridge = getPageBridge()
    if (!bridge) throw new Error('当前没有打开的页面（请先打开要改的那一页）')
    const layout = bridge.getLayout()
    const patch = parsePageSettingsPatch(args ?? {})
    // 网格 ⇄ 吸附的联动走编辑器同一个纯函数（工具栏 / 右栏也是它）。
    const effective = withGridSnap(layout.page, patch)
    const nextPage = { ...layout.page, ...effective }
    const nodes = boundNodes(nextPage, layout.nodes)
    const guides = boundGuides(nextPage, layout.page.userGuides)
    const clamped = nodes.filter((node, i) => {
      const before = layout.nodes[i]
      return (
        !before ||
        before.x !== node.x ||
        before.y !== node.y ||
        before.w !== node.w ||
        before.h !== node.h
      )
    }).length

    bridge.applyNodes(nodes, { ...effective, userGuides: guides })

    const applied = describePageSettings(effective)
    const result: PageSettingsResult = {
      page_id: layout.page.id,
      page_name: layout.page.name,
      applied,
      clamped_nodes: clamped,
      settings: {
        width: nextPage.width,
        height: nextPage.height,
        background: String(nextPage.background),
        layout: nextPage.layout,
        grid_visible: nextPage.gridVisible,
        grid_style: nextPage.gridStyle,
        grid_size: nextPage.gridSize,
        columns: nextPage.columns,
        gutter: nextPage.gutter,
        row_height: nextPage.rowHeight,
        margin_top: nextPage.marginTop,
        margin_right: nextPage.marginRight,
        margin_bottom: nextPage.marginBottom,
        margin_left: nextPage.marginLeft,
        snap: nextPage.snap,
        guides: nextPage.guides,
        rulers: nextPage.rulers,
      },
    }
    const note = clamped > 0 ? `（${clamped} 枚组件被夹回画布内）` : ''
    return {
      content: [{ type: 'text', text: `页面设置已改：${applied}${note}` }],
      details: result,
    }
  },
}

export const pageSettingsTools = [updatePageSettingsTool]
