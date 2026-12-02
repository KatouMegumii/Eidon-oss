/**
 * 「工作步骤展示」的四档 + 收起时机（照 DSH 的 `presentation-policy`）。
 *
 * 四个布尔就是全部差异，档位之间没有别的分支：
 *
 *   foldCompletedTurns      跑完的轮要不要把过程收起来
 *   stepGrouping            过程行收进组头（collapsed）/ 只在历史轮收（history）/ 不收（none）
 *   liveProcessDetail       运行中的组头后面要不要跟一行明细（"· pnpm test"）
 *   settledReasoningPreview 收起的思考行要不要露出首行预览
 *
 * 纯函数 + 一层很薄的持久化：策略可以单测，存储坏了就当没设置。
 */
import type { StepGrouping } from './transcriptFlow'

export type StepDisplayMode = 'compact' | 'standard' | 'detailed' | 'verbose'

/** 收起时机：回答结束就收 / 等下次发消息再收。 */
export type CollapseTiming = 'completion' | 'next-input'

export interface StepDisplayPolicy {
  mode: StepDisplayMode
  foldCompletedTurns: boolean
  stepGrouping: StepGrouping
  liveProcessDetail: boolean
  settledReasoningPreview: boolean
  collapseTiming: CollapseTiming
}

/** 默认**标准**档：与 DSH 一致（工具行默认收进组头）。 */
export const DEFAULT_STEP_DISPLAY_MODE: StepDisplayMode = 'standard'
export const DEFAULT_COLLAPSE_TIMING: CollapseTiming = 'completion'

interface ModeSpec {
  foldCompletedTurns: boolean
  stepGrouping: StepGrouping
  liveProcessDetail: boolean
  settledReasoningPreview: boolean
}

const MODE_SPECS: Record<StepDisplayMode, ModeSpec> = {
  compact: {
    foldCompletedTurns: true,
    stepGrouping: 'collapsed',
    liveProcessDetail: false,
    settledReasoningPreview: false,
  },
  standard: {
    foldCompletedTurns: true,
    stepGrouping: 'collapsed',
    liveProcessDetail: true,
    settledReasoningPreview: true,
  },
  detailed: {
    foldCompletedTurns: true,
    // 只有**已结束**的轮才收：跑的时候把行摊开，让人看见它在干什么。
    stepGrouping: 'history',
    liveProcessDetail: true,
    settledReasoningPreview: true,
  },
  verbose: {
    foldCompletedTurns: false,
    stepGrouping: 'none',
    liveProcessDetail: false,
    settledReasoningPreview: true,
  },
}

/** 设置里那一列选项（顺序 = 由收敛到展开）。 */
export const STEP_DISPLAY_MODES: ReadonlyArray<{
  id: StepDisplayMode
  label: string
  desc: string
}> = [
  { id: 'compact', label: '简洁', desc: '只留组头，不显示运行明细' },
  { id: 'standard', label: '标准', desc: '过程收进组头，运行中显示明细' },
  { id: 'detailed', label: '详细', desc: '运行中摊开，跑完再收' },
  { id: 'verbose', label: '完全展开', desc: '不分组，过程行一直可见' },
]

/** 收起时机的两项。 */
export const COLLAPSE_TIMINGS: ReadonlyArray<{
  id: CollapseTiming
  label: string
  desc: string
}> = [
  { id: 'completion', label: '回答结束后', desc: '一轮跑完立即收起过程' },
  { id: 'next-input', label: '下次有新消息时', desc: '跑完先留着，发下一条时再收' },
]

/** 模式 + 时机 → 策略对象（同一个输入永远同一个对象，方便 memo 比较）。 */
const POLICY_CACHE = new Map<string, StepDisplayPolicy>()

export function policyFor(
  mode: StepDisplayMode,
  collapseTiming: CollapseTiming = DEFAULT_COLLAPSE_TIMING,
): StepDisplayPolicy {
  const key = `${mode}:${collapseTiming}`
  const hit = POLICY_CACHE.get(key)
  if (hit !== undefined) return hit
  const policy: StepDisplayPolicy = {
    mode,
    collapseTiming,
    ...MODE_SPECS[mode],
  }
  POLICY_CACHE.set(key, policy)
  return policy
}

/** 存储键（Eidon 自己的命名空间）。 */
export const STEP_DISPLAY_KEY = 'eidon.chat.stepDisplay'

export interface StepDisplayPreference {
  mode: StepDisplayMode
  timing: CollapseTiming
}

export const DEFAULT_STEP_DISPLAY: StepDisplayPreference = {
  mode: DEFAULT_STEP_DISPLAY_MODE,
  timing: DEFAULT_COLLAPSE_TIMING,
}

const isMode = (value: unknown): value is StepDisplayMode =>
  value === 'compact' || value === 'standard' || value === 'detailed' || value === 'verbose'

const isTiming = (value: unknown): value is CollapseTiming =>
  value === 'completion' || value === 'next-input'

/** 读偏好；没有、坏了、存储不可用都当"没设置"（回落默认档）。 */
export function readStepDisplay(
  storage: Pick<Storage, 'getItem'> = window.localStorage,
): StepDisplayPreference {
  try {
    const raw = storage.getItem(STEP_DISPLAY_KEY)
    if (raw === null) return DEFAULT_STEP_DISPLAY
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return DEFAULT_STEP_DISPLAY
    const record = parsed as Record<string, unknown>
    return {
      mode: isMode(record['mode']) ? record['mode'] : DEFAULT_STEP_DISPLAY.mode,
      timing: isTiming(record['timing']) ? record['timing'] : DEFAULT_STEP_DISPLAY.timing,
    }
  } catch {
    return DEFAULT_STEP_DISPLAY
  }
}

/** 写偏好。隐私模式 / 存储被禁用时静默失败 —— 本次仍然生效。 */
export function writeStepDisplay(
  preference: StepDisplayPreference,
  storage: Pick<Storage, 'setItem'> = window.localStorage,
): void {
  try {
    storage.setItem(STEP_DISPLAY_KEY, JSON.stringify(preference))
  } catch {
    // 存不了就不存。
  }
}
