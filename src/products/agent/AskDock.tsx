/**
 * 提问浮窗：模型停下来问时，卡片长在**输入卡上方**（P7 · 规划原语）。
 *
 * 为什么在输入卡上而不是对话流里（2026-11-12 用户："能不能跟 dsh 一样，出现在
 * 对话框上的浮窗里"）：提问是**一次交互**，不是一条记录。它的位置应该跟"你要回话"
 * 这件事在一起 —— 用户正在往下看对话时，输入卡上方的卡片不会被滚走，也不会在两三层
 * 折叠（轮 → 过程组 → 工具卡）里被藏起来。
 *
 * 形制照 DSH 的 `QuestionComposer`（2026-11-12 用户圈了第一版："dsh 我印象里不长这样"）：
 *
 * ```
 *   改的是哪处                         1 / 3      ← eyebrow（header）+ 分页
 *   你说的「调了一下格式」，调的是哪一处？           ← 问题，16 / 500
 *   ┌ ○ 页面画布排版 ────────────────────────┐
 *   │   告诉我项目/页面，我 open_page 后读       │  ← 整行竖排；单选 ○（内点）/ 多选 ☐（打勾）
 *   └ ○ 对话框里的卡片显示 ────────────────────┘
 *   [ 其他… ]                                    ← 自由回答
 *                                     跳过  提交
 * ```
 *
 * 单选与多选**长得一样**（用户 2026-11-12："单选，多选就不要区分了呗，都是一样的，
 * 一个框 + 内容，只是能点一个还是点多个的区别"）：行首永远是那只方框，选中就打勾、
 * 字变蓝，**不铺底纹** —— 区别只在行为（点一个换一个 / 点一个加一个）。
 *
 * 第一版做错的两处，这里都改掉了：
 * ① 选项摊成一排 chips（DSH 是整行竖排，40 高一行，说明排在标签下面）；
 * ② 提交按钮复用了输入卡的圆形发信键（36×36 圆），两个字被裁成一个「提」。
 *    现在按钮走共享原语 `Button`（primary / ghost，`size="sm"`）。
 *
 * 多题**分页**（DSH 同）：一次只画一道，单选选完自动前进；「提交」没答完时跳到第一道未答的。
 * 「跳过」只跳过当前这道（交一份空回答），不是取消这一轮。
 */
import { useEffect, useState } from 'react'
import { Check, ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '../../components/controls/Button'
import {
  answerQuestion,
  keepWaiting,
  pauseQuestion,
  resumeQuestion,
  usePendingQuestions,
  type AskUserAnswer,
  type AskUserQuestion,
  type PendingQuestion,
} from '../../lib/ai/askUser'

/** 一个问题的草稿：选中了哪些选项 + 自由回答那一格。 */
interface Draft {
  selected: string[]
  custom: string
}

const emptyDraft = (): Draft => ({ selected: [], custom: '' })

/** 答完没有：选了选项，或者自由回答里真的打了字。 */
const answered = (draft: Draft | undefined): boolean =>
  draft !== undefined && (draft.selected.length > 0 || draft.custom.trim() !== '')

/** 点一个选项：多选是加/去选，单选是换选中（再点一次取消）。 */
function toggle(question: AskUserQuestion, draft: Draft, label: string): Draft {
  if (question.multiSelect) {
    const selected = draft.selected.includes(label)
      ? draft.selected.filter((value) => value !== label)
      : [...draft.selected, label]
    return { ...draft, selected }
  }
  return { ...draft, selected: draft.selected.includes(label) ? [] : [label] }
}

/** 剩余时长 → `1:47`（分钟不补零，秒补两位）。 */
function clock(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const minutes = Math.floor(total / 60)
  return `${minutes}:${String(total % 60).padStart(2, '0')}`
}

/** 把草稿收成答案（跳过的那道就是空回答，`normalizeAnswers` 会把它丢掉）。 */
function collectAnswers(
  questions: readonly AskUserQuestion[],
  drafts: Record<string, Draft>,
): AskUserAnswer[] {
  return questions.flatMap((entry) => {
    const draft = drafts[entry.id] ?? emptyDraft()
    if (!answered(draft)) return []
    const custom = draft.custom.trim()
    return [
      {
        questionId: entry.id,
        selected: draft.selected,
        ...(custom === '' ? {} : { custom }),
      },
    ]
  })
}

function QuestionForm({ request }: { request: PendingQuestion }) {
  const questions = request.questions
  const [index, setIndex] = useState(0)
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(questions.map((question) => [question.id, emptyDraft()])),
  )

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (request.deadline === null) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [request.deadline])

  const question = questions[Math.min(index, questions.length - 1)]
  if (question === undefined) return null

  // 三态：暂停中（指针/焦点在卡片里）→ 已暂停；有时限 → 剩余 mm:ss；都没有 → 不限时。
  const waiting = request.paused
    ? '已暂停'
    : request.deadline === null
      ? null
      : `剩余 ${clock(request.deadline - now)}`
  const timed = request.deadline !== null || request.paused
  const draft = drafts[question.id] ?? emptyDraft()
  const multi = questions.length > 1
  // 「提交」能不能点，看的是**当前这道**答没答 —— 不是"全部答完"。
  // 之前写成 `every(...)`，于是只有文本题、又没有选项时：用户填了字，按钮还是灰的，
  // 而「点提交跳到第一道没答的」那段逻辑永远执行不到（用户 2026-11-12："点不了提交"）。
  const canLeave = answered(draft)

  const write = (next: Draft) => setDrafts((current) => ({ ...current, [question.id]: next }))

  const pick = (label: string) => {
    write(toggle(question, draft, label))
    // 单选答完就翻到下一道（DSH 同）；最后一道停着等「提交」。
    if (!question.multiSelect && index < questions.length - 1) setIndex(index + 1)
  }

  const send = () => {
    // 没答全就跳到第一道没答的（DSH 同），而不是把半份答案交出去。
    const missing = questions.findIndex((entry) => !answered(drafts[entry.id]))
    if (missing >= 0) {
      setIndex(missing)
      return
    }
    answerQuestion(request.id, collectAnswers(questions, drafts))
  }

  /** 往前走一步：还有下一道就翻页（Enter 与「下一题」都走这里），最后一道就交卷。 */
  const advance = () => {
    if (index < questions.length - 1) setIndex(index + 1)
    else send()
  }

  /** 跳过当前这道：清掉它的草稿，翻下一道；最后一道就交卷（这一道以空回答交出去）。 */
  const skip = () => {
    const cleared = { ...drafts, [question.id]: emptyDraft() }
    setDrafts(cleared)
    if (index < questions.length - 1) setIndex(index + 1)
    else answerQuestion(request.id, collectAnswers(questions, cleared))
  }

  return (
    <div
      className="agent-ask"
      /* 正看着、正在打字就别把卡片抽走（照 DSH）。 */
      onFocus={() => pauseQuestion(request.id)}
      onBlur={() => resumeQuestion(request.id)}
    >
      {(question.header !== undefined || multi || question.multiSelect) && (
        <div className="agent-ask__head">
          <span className="agent-ask__eyebrow">{question.header ?? ''}</span>
          {/* 右侧：可多选的提示 + 分页。选题的框单选/多选长得一样（用户 2026-11-12），
              所以"能不能多选"只剩这一处说 —— 只在可多选时出现。 */}
          <span className="agent-ask__head-aside">
            {waiting !== null && (
              <span className="agent-ask__timer" aria-live="off">
                {waiting}
              </span>
            )}
            {timed && (
              <button
                type="button"
                className="agent-ask__wait"
                onClick={() => keepWaiting(request.id)}
              >
                慢慢回答
              </button>
            )}
            {question.multiSelect && <span className="agent-ask__hint">可多选</span>}
            {multi && (
              <span className="agent-ask__pager">
                <button
                  type="button"
                  className="agent-ask__step"
                  aria-label="上一题"
                  disabled={index === 0}
                  onClick={() => setIndex(index - 1)}
                >
                  <ChevronLeft size={14} />
                </button>
                <span className="agent-ask__count">
                  {index + 1} / {questions.length}
                </span>
                <button
                  type="button"
                  className="agent-ask__step"
                  aria-label="下一题"
                  disabled={index === questions.length - 1}
                  onClick={() => setIndex(index + 1)}
                >
                  <ChevronRight size={14} />
                </button>
              </span>
            )}
          </span>
        </div>
      )}

      {/* 中间这截自己滚：题多 / 选项多时卡片有边，头（页码）与尾（跳过 / 提交）不滚走。 */}
      <div className="agent-ask__body">
        <div className="agent-ask__title">{question.question}</div>

        {question.options.length > 0 && (
          <div className="agent-ask__options" role="group" aria-label={question.question}>
            {question.options.map((option) => (
              <button
                key={option.label}
                type="button"
                className="agent-ask__option"
                aria-pressed={draft.selected.includes(option.label)}
                onClick={() => pick(option.label)}
              >
                {/* 单选 = 圆（里面一个实心点），多选 = 方框（选中打勾）：
                    形状本身就是"只能选一个 / 可以选多个"，不需要额外说明。
                    两者同一只 20 的盒子、同一条基线、同一种 1px 描边。 */}
                <span
                  className="agent-ask__marker"
                  data-shape={question.multiSelect ? 'box' : 'radio'}
                  aria-hidden="true"
                >
                  {question.multiSelect && draft.selected.includes(option.label) ? (
                    <Check size={12} strokeWidth={2.4} />
                  ) : null}
                </span>
                <span className="agent-ask__option-body">
                  <span className="agent-ask__option-label">{option.label}</span>
                  {option.description !== undefined && (
                    <span className="agent-ask__option-desc">{option.description}</span>
                  )}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* 自由回答一直给（选项里没有的答案不该逼用户去选一个「最像的」）。 */}
        <input
          className="agent-ask__input"
          value={draft.custom}
          placeholder="其他…"
          aria-label="其他回答"
          onChange={(event) => write({ ...draft, custom: event.target.value })}
          onKeyDown={(event) => {
            // 只有文本题的卡片除了「下一题」没有别的出口 —— Enter 走一步（DSH 同）。
            // 输入法组字时的 Enter 是在选候选词，不能拦。
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
            event.preventDefault()
            if (canLeave) advance()
          }}
        />
      </div>

      {/* 成对的"次要 / 主要"照全仓那一套（对话框的取消 / 确定）：`secondary` + `primary`、
          默认档 28 高 —— 之前用 `ghost` + `sm`，又小又不成对，看着像两个不同来源的按钮。 */}
      <div className="agent-ask__actions">
        <Button variant="secondary" onClick={skip}>
          跳过
        </Button>
        <Button variant="primary" onClick={send} disabled={!canLeave}>
          提交
        </Button>
      </div>
    </div>
  )
}

export function AskDock() {
  const pending = usePendingQuestions()
  if (pending.length === 0) return null
  return (
    <section className="agent-dock agent-dock--ask" aria-label="等你回答">
      {pending.map((request) => (
        <QuestionForm key={request.id} request={request} />
      ))}
    </section>
  )
}
