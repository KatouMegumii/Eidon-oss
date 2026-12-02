/**
 * `ask_user_question` —— 让模型**停下来问**，而不是猜着做（P7 · 规划原语）。
 *
 * 为什么是一个工具而不是提示词里一句"拿不准就问"：提示词是请求，模型完全可以不理；
 * 工具是**回路里的一步** —— 调用它，这一轮就挂在 `await` 上，直到用户点了选项或填了
 * 自由回答，工具才带着答案返回。与 `beforeToolCall` 的确认通道是同一种东西（把决定权
 * 交回用户），只是粒度从"准不准"变成了"选哪个"。
 *
 * 三条口径写死在这里：
 *
 * ① 通道与界面分居两侧。本模块只管"谁在等、答了什么"（纯 TS，模块级 store），
 *    界面在 `products/agent/AskDock.tsx`（输入卡上方那张浮窗）订阅 —— 与 `lib/artifactsNav` /
 *    `lib/canvasPreview` 同一条老路（模块级状态 + `useSyncExternalStore`，不进 Zustand）。
 *    理由很实际：这个问题只属于**那一次工具调用**，是瞬态；会话记录另有 transcript。
 * ② **没有界面接上就失败**。工具直接报错，而不是静默返回一个空答案 ——
 *    "忘记接"变成"看起来问过了"是这里最坏的失败方式。
 * ③ **取消必须放掉挂着的提问**。一轮被停止 / 会话被切走时，工具不能永远挂在
 *    `await` 上（否则那一轮的取消就只是界面上的假象），所以 `cancelPendingQuestions`
 *    由 store 的 `resolveApproval` 一并调用（停止与切会话都走那里）。
 */
import { useSyncExternalStore } from 'react'

/** 一次最多问几个问题；再多就不是"问一句"，是问卷。 */
export const MAX_QUESTIONS = 3
/** 每个问题最多几个选项（其余走自由回答）。 */
export const MAX_OPTIONS = 6
export const MAX_QUESTION_CHARS = 300
export const MAX_OPTION_CHARS = 80
export const MAX_CUSTOM_CHARS = 500
/** 默认让 agent 等多久（超时就放它走，不再干等）。 */
export const ASK_TIMEOUT_MS = 120_000

export interface AskUserOption {
  label: string
  description?: string
}

export interface AskUserQuestion {
  /** 本次提问内的稳定 id（`q1` / `q2`），回答按它对上。 */
  id: string
  /** 一行小标题（可空）。 */
  header?: string
  question: string
  /** 空数组 = 纯自由回答。 */
  options: AskUserOption[]
  multiSelect: boolean
}

export interface AskUserAnswer {
  questionId: string
  /** 选中的选项 label（多选可多个；自由回答时为空）。 */
  selected: string[]
  /** 自由回答的文字（没填就没有这一格）。 */
  custom?: string
}

/** 正在等用户回答的一次提问。`id` = 发起它的工具调用 id。 */
export interface PendingQuestion {
  id: string
  questions: AskUserQuestion[]
  askedAt: number
  /**
   * 这次等待的截止时刻（unix ms）。`null` = 不限时（没设超时，或用户点了「慢慢回答」）。
   *
   * 界面拿它算倒计时；**真正的超时**是 `askUser` 里那枚 timer，这个字段只负责显示。
   */
  deadline: number | null
  /** 指针/焦点在卡片里时暂停（照 DSH：正看着、正在打字，就别把它抽走）。 */
  paused: boolean
}

interface PendingEntry {
  request: PendingQuestion
  /** `null` = 用户没答（取消 / 停止 / 切走 / 超时）。 */
  resolve: (answers: AskUserAnswer[] | null) => void
  /** 剩下的等待时长（暂停时冻结在这里）。 */
  remaining: number
  /** 这一段是什么时候开始跑的，用来算"已经过了多久"。 */
  startedAt: number
  timer: ReturnType<typeof setTimeout> | null
}

const pending = new Map<string, PendingEntry>()
let snapshot: PendingQuestion[] = []
const listeners = new Set<() => void>()

function rebuild(): void {
  // 按提问先后排：同一时刻只该有一次提问，但并行工具调用时也保持稳定顺序。
  snapshot = [...pending.values()]
    .map((entry) => entry.request)
    .sort((left, right) => left.askedAt - right.askedAt)
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * 界面上正在等回答的提问（可能为空）。
 *
 * `getSnapshot` 返回同一份数组引用，只有提问集合变化才换 —— 否则
 * `useSyncExternalStore` 每次渲染都会认为状态变了。
 */
export function usePendingQuestions(): readonly PendingQuestion[] {
  return useSyncExternalStore(subscribe, () => snapshot)
}

/** 非 React 读法（测试 / `ProcessGroup` 的"这一组里有提问吗"）。 */
export function pendingQuestions(): readonly PendingQuestion[] {
  return snapshot
}

export function findPendingQuestion(id: string): PendingQuestion | undefined {
  return pending.get(id)?.request
}

/**
 * 发起一次提问，等用户回答。
 *
 * 解析成 `answers`；被取消时解析成 `null`（调用方据此报错，让模型知道"没问到"）。
 * 同一个工具调用重复提问时，先前那次按取消处理 —— 不留两个都活着的 resolver。
 */
export function askUser(
  id: string,
  questions: AskUserQuestion[],
  options: { timeoutMs?: number | null } = {},
): Promise<AskUserAnswer[] | null> {
  if (questions.length === 0) return Promise.resolve(null)
  const previous = pending.get(id)
  if (previous !== undefined) stopTimer(previous)
  previous?.resolve(null)

  const timeoutMs = options.timeoutMs ?? null
  const now = Date.now()
  const entry: PendingEntry = {
    request: {
      id,
      questions,
      askedAt: now,
      deadline: timeoutMs === null ? null : now + timeoutMs,
      paused: false,
    },
    resolve: () => {},
    remaining: timeoutMs ?? 0,
    startedAt: now,
    timer: null,
  }
  const promise = new Promise<AskUserAnswer[] | null>((resolve) => {
    entry.resolve = resolve
  })
  pending.set(id, entry)
  if (timeoutMs !== null) armTimer(entry)
  rebuild()
  return promise
}

/** 清掉 timer（不动 remaining）。 */
function stopTimer(entry: PendingEntry): void {
  if (entry.timer !== null) {
    clearTimeout(entry.timer)
    entry.timer = null
  }
}

/** 按 `remaining` 挂上 timer；到点就**放掉这一轮**（agent 拿着错误往下走）。 */
function armTimer(entry: PendingEntry): void {
  stopTimer(entry)
  entry.startedAt = Date.now()
  entry.request.deadline = Date.now() + entry.remaining
  entry.timer = setTimeout(() => {
    // 已经答过 / 被取消的那条不会再在表里。
    if (pending.get(entry.request.id) !== entry) return
    pending.delete(entry.request.id)
    entry.timer = null
    rebuild()
    entry.resolve(null)
  }, entry.remaining)
}

/**
 * 暂停倒计时（指针 / 焦点进到卡片里）。
 *
 * 只对**设了超时**、且还没暂停的那条生效；冻结已经走过的时长，失焦后再续上。
 */
export function pauseQuestion(id: string): void {
  const entry = pending.get(id)
  if (entry === undefined || entry.timer === null) return
  const spent = Date.now() - entry.startedAt
  entry.remaining = Math.max(0, entry.remaining - spent)
  stopTimer(entry)
  entry.request.deadline = null
  entry.request.paused = true
  rebuild()
}

/** 恢复倒计时（焦点离开卡片）。 */
export function resumeQuestion(id: string): void {
  const entry = pending.get(id)
  if (entry === undefined || !entry.request.paused) return
  entry.request.paused = false
  if (entry.remaining > 0) armTimer(entry)
  else entry.request.deadline = null
  rebuild()
}

/**
 * 「慢慢回答」：这次等待不再计时（照 DSH）。
 *
 * 界面据此把倒计时换成一个静态的"不限时"，agent 会一直等着。
 */
export function keepWaiting(id: string): void {
  const entry = pending.get(id)
  if (entry === undefined) return
  stopTimer(entry)
  entry.request.deadline = null
  entry.request.paused = false
  rebuild()
}

/** 界面上的回答。不存在的 id（已被取消）静默忽略。 */
export function answerQuestion(id: string, answers: AskUserAnswer[]): void {
  const entry = pending.get(id)
  if (entry === undefined) return
  stopTimer(entry)
  pending.delete(id)
  rebuild()
  entry.resolve(answers)
}

/**
 * 放掉所有挂着的提问。返回放掉了几个（停止按钮据此决定要不要刷新那一轮的状态）。
 *
 * 由 `agentStore.resolveApproval` 调用：停止、切会话、清空都走那里。
 */
export function cancelPendingQuestions(): number {
  if (pending.size === 0) return 0
  const entries = [...pending.values()]
  pending.clear()
  rebuild()
  for (const entry of entries) {
    stopTimer(entry)
    entry.resolve(null)
  }
  return entries.length
}

/** 测试用：清空（含 resolver），不触发界面。 */
export function resetPendingQuestions(): void {
  for (const entry of pending.values()) stopTimer(entry)
  pending.clear()
  snapshot = []
}

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text

/**
 * 把模型给的参数收成界面上能画的样子。
 *
 * 这里**不是**校验（`typebox` 已经在 schema 里声明了形状），而是"离奇输入也不炸"：
 * 空问题、空选项、超长文字都收掉，模型多问几个就截断。导出的目的是单独测。
 */
export function normalizeQuestions(raw: unknown): AskUserQuestion[] {
  if (!Array.isArray(raw)) return []
  const out: AskUserQuestion[] = []
  for (const item of raw.slice(0, MAX_QUESTIONS)) {
    if (typeof item !== 'object' || item === null) continue
    const record = item as Record<string, unknown>
    const question = typeof record.question === 'string' ? record.question.trim() : ''
    if (question === '') continue
    const options: AskUserOption[] = []
    if (Array.isArray(record.options)) {
      for (const option of record.options.slice(0, MAX_OPTIONS)) {
        if (typeof option !== 'object' || option === null) continue
        const entry = option as Record<string, unknown>
        const label = typeof entry.label === 'string' ? entry.label.trim() : ''
        if (label === '') continue
        const description =
          typeof entry.description === 'string' && entry.description.trim() !== ''
            ? clip(entry.description.trim(), MAX_QUESTION_CHARS)
            : undefined
        options.push({
          label: clip(label, MAX_OPTION_CHARS),
          ...(description ? { description } : {}),
        })
      }
    }
    const header =
      typeof record.header === 'string' && record.header.trim() !== ''
        ? clip(record.header.trim(), MAX_OPTION_CHARS)
        : undefined
    out.push({
      id: `q${out.length + 1}`,
      ...(header ? { header } : {}),
      question: clip(question, MAX_QUESTION_CHARS),
      options,
      // 没有选项时"多选"没有意义。
      multiSelect: options.length > 0 && record.multi_select === true,
    })
  }
  return out
}

/** 收一次回答：丢掉不属于本问题的选项、空字符串，自定义答案截断。 */
export function normalizeAnswers(
  questions: readonly AskUserQuestion[],
  raw: unknown,
): AskUserAnswer[] {
  const byId = new Map(questions.map((question) => [question.id, question]))
  const out: AskUserAnswer[] = []
  if (!Array.isArray(raw)) return out
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const record = item as Record<string, unknown>
    const questionId = typeof record.questionId === 'string' ? record.questionId : ''
    const question = byId.get(questionId)
    if (question === undefined) continue
    const allowed = new Set(question.options.map((option) => option.label))
    const selected = Array.isArray(record.selected)
      ? record.selected
          .filter((value): value is string => typeof value === 'string' && allowed.has(value))
          .slice(0, question.multiSelect ? MAX_OPTIONS : 1)
      : []
    const custom =
      typeof record.custom === 'string' && record.custom.trim() !== ''
        ? clip(record.custom.trim(), MAX_CUSTOM_CHARS)
        : undefined
    if (selected.length === 0 && custom === undefined) continue
    out.push({ questionId, selected, ...(custom ? { custom } : {}) })
  }
  return out
}
