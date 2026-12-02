/**
 * Agent tools (P7).
 *
 * A tool is the only way the model can touch Eidon, so each one is a thin,
 * bounded wrapper over an **existing** Tauri command — never a new capability
 * invented for the model. The model gets schema-level facts, not the dataset:
 * `DatasetVersion` immutability and "no large data into the model context" are
 * both load-bearing rules here (`docs/ENGINEERING.md` §3, §6).
 */
import { Type, type TSchema } from 'typebox'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import { fileIngestApi, type VersionProfile } from '../fileIngestApi'
import { pageLayoutApi } from '../pageLayoutApi'
import { summarizeLayout, MAX_LAYOUT_NODES, type LayoutSummary } from './layoutSummary'
import { getPageBridge } from '../bridges'
import type { CanvasChange } from '../../contracts/canvas'
import { applyOps, parseOps, summarizePatch, type PatchResult } from './canvasPatch'

/** 干跑结果：一句人话 + （页面工具才有）画布上要高亮的组件。 */
export interface ToolPreview {
  text: string
  canvas?: { pageId: string; changes: CanvasChange[] }
}

/**
 * An agent tool plus the one thing `pi` does not model: **whether the user has
 * to agree before it runs**.
 *
 * Read-only tools are `auto`; anything that changes the user's data is `ask`.
 * The gate itself lives in `beforeToolCall` (`agent.ts`) — this is only the
 * declaration, so a new tool cannot be added without answering the question.
 */
export interface EidonTool<
  TParameters extends TSchema = TSchema,
  TDetails = unknown,
> extends AgentTool<TParameters, TDetails> {
  permission: 'auto' | 'ask'
  /**
   * 这个工具最多等多久（毫秒）。`undefined` = 用默认值（`DEFAULT_TOOL_TIMEOUT_MS`），
   * `null` = **不限时**（自己控时；见 `ask_user_question` 的 2 分钟倒计时）。
   *
   * 超时不是"取消底层命令"（Tauri 那条指令还在跑），而是**不再等它** ——
   * 模型拿到一次错误结果，可以改道，而不是整条回路挂死。
   */
  timeoutMs?: number | null
  /**
   * 执行前的**干跑**，给确认卡片（和画布高亮）用。
   *
   * 让用户在点头之前看见"到底要改什么"，而不是先执行再报告 —— 后者是请求原谅，
   * 不是征求同意。必须是纯的：不改任何东西。
   */
  preview?: (args: unknown) => ToolPreview
}

/** Cap how much of one profile can reach the model's context. */
export const MAX_PROFILE_FIELDS = 60
export const MAX_PROFILE_TOP_VALUES = 5

export interface ProfileSummaryField {
  name: string
  dtype: string
  /** 0–1, rounded to 4 decimals. */
  null_ratio: number
  unique_count: number
  min: string | null
  max: string | null
  mean: number | null
  median: number | null
  /** At most `MAX_PROFILE_TOP_VALUES` entries. */
  top_values: string[]
}

export interface ProfileSummary {
  version_id: string
  row_count: number
  field_count: number
  /** 字段数超过上限、只发了前 `MAX_PROFILE_FIELDS` 个。 */
  truncated: boolean
  /** 结果不完整的一等标记（P5 统一形状），空数组表示完整。 */
  quality: string[]
  fields: ProfileSummaryField[]
}

const round4 = (n: number) => Math.round(n * 10_000) / 10_000

/**
 * Project a full `VersionProfile` down to what a model can actually use.
 *
 * The raw profile carries a histogram and a top-value table per column — useful
 * for a chart, far too much for a prompt. Pure and separately tested so the
 * bound is a property of the function, not of whoever calls it.
 */
export function summarizeProfile(profile: VersionProfile): ProfileSummary {
  const fields = profile.fields.slice(0, MAX_PROFILE_FIELDS).map((f) => ({
    name: f.name,
    dtype: f.dtype,
    null_ratio: round4(f.null_ratio),
    unique_count: f.unique_count,
    min: f.min,
    max: f.max,
    mean: f.mean,
    median: f.median,
    top_values: f.top_values.slice(0, MAX_PROFILE_TOP_VALUES).map((t) => t.value),
  }))

  return {
    version_id: profile.version_id,
    row_count: profile.row_count,
    field_count: profile.field_count,
    truncated: profile.fields.length > MAX_PROFILE_FIELDS,
    quality: profile.quality.map((q) => q.message),
    fields,
  }
}

const profileParams = Type.Object({
  version_id: Type.String({
    description: 'DatasetVersion 的 id（数据集版本，不是 dataset id）',
  }),
})

export const getDatasetProfileTool: EidonTool<typeof profileParams, ProfileSummary> = {
  name: 'get_dataset_profile',
  label: '读取数据集字段',
  description:
    '读取一个 DatasetVersion 的字段清单与质量摘要：字段名、类型、空值率、唯一值数、' +
    '数值列的均值/中位数、少量取值样例，以及"结果是否不完整"的标记。' +
    `字段数超过 ${MAX_PROFILE_FIELDS} 时会截断并置 truncated。不含任何行级明细。`,
  parameters: profileParams,
  permission: 'auto',
  execute: async (_toolCallId, { version_id }) => {
    // Throwing (rather than describing the failure in `content`) is the
    // contract: pi-agent-core turns it into an error tool result the model can
    // react to, and keeps `details` out of the transcript.
    const profile = await fileIngestApi.profileVersion(version_id)
    const summary = summarizeProfile(profile)
    return {
      content: [{ type: 'text', text: JSON.stringify(summary) }],
      details: summary,
    }
  },
}

/* ── 页面（画布）工具 ────────────────────────────────────────────────────
   两个都要求"页面正开着"：读与写都走 `pageBridge`，而桥只在页面编辑器挂载时存在。
   让 AI 改一个没打开的页面意味着绕过撤销栈直接写库 —— 那是我们要避免的那条路。 */

export { summarizeLayout, MAX_LAYOUT_NODES }
export type { LayoutSummary, LayoutChartSummary } from './layoutSummary'
const emptyParams = Type.Object({})

export const getPageLayoutTool: EidonTool<typeof emptyParams, LayoutSummary> = {
  name: 'get_page_layout',
  label: '读取当前页面',
  description:
    '读取**当前打开的页面**：整页设置（尺寸 / 背景 / 布局 / 网格 / 边距 / 吸附与参考线开关），' +
    '以及组件清单（每枚的 id、类型、名字、位置与尺寸、是否隐藏/锁定）；文本组件给一小段内容预览，' +
    '图表组件给画法 / 数据集 / 行 / 列 / 值 / Top N 摘要（完整样式用 get_chart）。' +
    `组件超过 ${MAX_LAYOUT_NODES} 枚时会截断并置 truncated。改页面之前先用它看清现状。`,
  parameters: emptyParams,
  permission: 'auto',
  execute: async () => {
    const bridge = getPageBridge()
    if (!bridge) throw new Error('当前没有打开的页面（请先打开要看的页面）')
    const summary = summarizeLayout(bridge.getLayout())
    return {
      content: [{ type: 'text', text: JSON.stringify(summary) }],
      details: summary,
    }
  },
}

const readPageParams = Type.Object({
  page_id: Type.String({ description: '页面的 id（不是项目 id）' }),
})

export const readPageTool: EidonTool<typeof readPageParams, LayoutSummary> = {
  name: 'read_page',
  label: '读取页面',
  description:
    '读**任意**页面（不需要它正开着）：整页设置、组件清单、位置尺寸、隐藏/锁定、文本预览、图表配置摘要。' +
    '改页面仍然只能改**当前打开的**那一页（apply_canvas_patch / create_chart / update_chart /' +
    'update_page_settings）；要改别的页，先用 open_page 把用户带过去。' +
    `组件超过 ${MAX_LAYOUT_NODES} 枚时会截断并置 truncated。`,
  parameters: readPageParams,
  permission: 'auto',
  execute: async (_toolCallId, { page_id }) => {
    const layout = await pageLayoutApi.get(page_id)
    const summary = summarizeLayout(layout)
    return {
      content: [{ type: 'text', text: JSON.stringify(summary) }],
      details: summary,
    }
  },
}

const patchParams = Type.Object({
  ops: Type.Array(Type.Object({}, { additionalProperties: true }), {
    description:
      '要执行的操作数组。每个操作形如 ' +
      '{"op":"add","kind":"text","text":"标题"} / ' +
      '{"op":"move","id":"...","x":40,"y":80} / ' +
      '{"op":"resize","id":"...","w":320,"h":180} / ' +
      '{"op":"rename","id":"...","name":"标题"} / ' +
      '{"op":"remove","id":"..."} / ' +
      '{"op":"set","id":"...","hidden":true} / ' +
      '{"op":"style","id":"...","style":{"size":32,"weight":600,"color":"#1d2532","align":"center"},"fill":"#ffffff"} / ' +
      '{"op":"group","ids":["...","..."],"name":"标题组"} / ' +
      '{"op":"ungroup","id":"..."} / ' +
      '{"op":"duplicate","id":"..."}。' +
      'add 不用给坐标（会自动找空位）；style 只用于文本 / 图片 / 分割线（图表样式用 update_chart）。',
  }),
})

export const applyCanvasPatchTool: EidonTool<typeof patchParams, PatchResult> = {
  name: 'apply_canvas_patch',
  label: '修改页面',
  description:
    '在当前打开的页面上执行一组组件改动（新增文本/图片/分割线 / 移动 / 改尺寸 / 改名 / 删除 / 显隐锁定 /' +
    '改组件样式 / 成组与解组 / 复制）。' +
    '整份校验、整份生效：任何一个 id 对不上就整份拒绝。**锁定的组件不会被移动或删除**（样式照旧可改）。' +
    '图表配置用 create_chart / update_chart，整页设置用 update_page_settings；' +
    '改完会落到画布的撤销栈上，用户可以一次撤销。',
  parameters: patchParams,
  // 会改用户的东西 —— 必须经用户确认（见 `beforeToolCall` 的权限闸门）。
  permission: 'ask',
  preview: (args) => {
    // 真·干跑：`applyOps` 是纯函数，不碰桥、不碰画布。
    const ops = parseOps((args as { ops?: unknown } | undefined)?.ops)
    const bridge = getPageBridge()
    if (!bridge) return { text: '当前没有打开的页面' }
    const layout = bridge.getLayout()
    const result = applyOps(layout.nodes, ops, layout.page)
    return {
      text: summarizePatch(result.lines, result.skippedLocked),
      canvas: { pageId: layout.page.id, changes: result.changes },
    }
  },
  execute: async (_toolCallId, params) => {
    const bridge = getPageBridge()
    if (!bridge) throw new Error('当前没有打开的页面（请先打开要改的页面）')
    const ops = parseOps(params.ops)
    const layout = bridge.getLayout()
    const result = applyOps(layout.nodes, ops, layout.page)
    bridge.applyNodes(result.nodes)
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            applied: result.lines.length,
            summary: summarizePatch(result.lines, result.skippedLocked),
            skipped_locked: result.skippedLocked,
            // 新增 / 复制出来的 id 要交回去：模型下一步（改样式、建图表）要用它。
            changes: result.changes.map(({ id, kind, label }) => ({ id, kind, label })),
          }),
        },
      ],
      details: result,
    }
  },
}

/**
 * 内置工具按**来源**分组登记（P7 · 拓展）。
 *
 * 注意这里只定义、不登记：登记在 `builtinTools.ts`（它 import 本模块），
 * 于是依赖是单向的 `builtinTools → tools`，没有循环。
 */
export const builtinDataTools: EidonTool[] = [getDatasetProfileTool]
export const builtinCanvasTools: EidonTool[] = [
  getPageLayoutTool,
  readPageTool,
  applyCanvasPatchTool,
]
