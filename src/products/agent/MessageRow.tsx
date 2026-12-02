/**
 * 对话里的"一条消息"：用户消息 / 助手消息 / 失败行 / 复制按钮。
 *
 * 从 `AgentWindow.tsx` 拆出来（2026-10-22，当时的裁决：
 * 外壳 1398 行 → 外壳 + `MessageRow` + `useAgentComposer` + `TurnFooter`）。
 * 这里只放**渲染**，不碰 store 与发送逻辑 —— 那些留在外壳里。
 */
import { memo, useEffect, useRef, useState } from 'react'
import { MarkdownBody } from './MarkdownBody'
import { TurnChangesCard } from './TurnChangesCard'
import { TurnUsagePill } from './TurnUsagePill'
import { Check, Copy, Database, FileText, GitBranch, RefreshCw, SquarePen } from 'lucide-react'
import { friendlyError } from '../../lib/ai/friendlyError'
import { StateDot } from './transcriptPrimitives'
import type { ChatItem } from '../../lib/ai/transcript'
import type { PatchChangeView } from '../../lib/ai/toolViews'
import { formatMessageClock } from '../../lib/ai/sessionDisplay'
import { refLabel } from '../../lib/ai/refs'

/**
 * 本轮失败（照 DSH 的 `TurnErrorItem`）：红点 + 红色标题 + 次级色的一句话。
 *
 * 原始报文仍然保留，但收进 tooltip —— 常态不铺一段 JSON（本仓"少写文字"）。
 */
export function ErrorRow({ raw }: { raw: string }) {
  const error = friendlyError(raw)
  return (
    <div className="ai-error" role="status">
      <StateDot state="error" />
      <span className="ai-error__copy">
        <span className="ai-error__title">本轮运行失败</span>
        <span className="ai-error__message" data-tooltip={error.detail}>
          {error.summary}
        </span>
      </span>
      {error.code && <code className="ai-error__code">{error.code}</code>}
    </div>
  )
}

/**
 * 用户消息的「复制」：点一下复制正文，按钮原地变成「已复制」1.2s。
 * 跟代码块 / 取色盘同一套反馈（用户 2026-10-19："最后也要带上发送时间和复制按钮"）。
 */
function CopyMessageButton({
  text,
  variant = 'meta',
}: {
  text: string
  /** `action` = 轮末动作行里那枚 28px 的图标钮（照 DSH）；默认是用户消息那排 22px。 */
  variant?: 'meta' | 'action'
}) {
  const action = variant === 'action'
  const iconSize = action ? 15 : 13
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (timer.current != null) window.clearTimeout(timer.current)
    },
    [],
  )

  return (
    <button
      type="button"
      className={action ? 'ai-msg__icon' : `ai-msg__copy${copied ? ' ai-msg__copy--done' : ''}`}
      data-tooltip={copied ? '已复制' : '复制'}
      aria-label={copied ? '已复制' : action ? '复制' : '复制这条消息'}
      onClick={() => {
        void Promise.resolve(navigator.clipboard?.writeText(text))
          .then(() => {
            setCopied(true)
            if (timer.current != null) window.clearTimeout(timer.current)
            timer.current = window.setTimeout(() => setCopied(false), 1200)
          })
          .catch(() => undefined)
      }}
    >
      {copied ? (
        <Check size={iconSize} strokeWidth={1.8} aria-hidden="true" />
      ) : (
        <Copy size={iconSize} strokeWidth={1.8} aria-hidden="true" />
      )}
    </button>
  )
}

/**
 * 消息收尾那一排的显隐（助手轮末动作行 / 用户消息的时间那排，用户 2026-11-06 第四轮）。
 *
 * **不显示 = 不渲染**：`shown` 为 false 时这一排**一枚按钮都不进 DOM**，只留一个定高的
 * 空盒子（`.ai-msg__actions` 28px / `.ai-msg__meta` 24px），所以显形 / 收起都不跳高度。
 *
 * 为什么不交给 CSS（这一排改过四轮，前三轮都栽在这）：`opacity` 归零、`visibility: hidden`、
 * `:hover` / `:focus-within` / `@media (hover: …)` 全都只是"让这一层不绘制"，而应用内
 * WebView（WKWebView）对这次绘制失效的记账不可靠 —— 屏幕上留下的是**旧栅格**：取消 hover
 * 之后那排按钮还挂在画面上，再压到某枚按钮上，只有那一小块被重绘才"消失"
 * （用户原话："跟缓存留在画面上了一样"）。DOM 里没有的东西不需要重绘 —— 这是唯一
 * 不押在引擎记账上的写法。见 `docs/ENGINEERING.md` §4.5。
 *
 * 唯一的"要留住"：用量弹窗 portal 到 body，指针一进弹窗就不在这条消息上了 —— 弹窗开着时
 * 这排按钮必须继续挂着（锚点在它里面），所以弹窗的开关提到这一层算进 `shown`。
 */
function useRowReveal(revealed: boolean) {
  const [usageOpen, setUsageOpen] = useState(false)
  return {
    /** 这一排要不要真的画出来。false = 只剩占位的那只空盒子。 */
    shown: revealed || usageOpen,
    /** 用量弹窗的开关（开着时这一排不许收）。 */
    setUsageOpen,
  }
}

interface UserMessageProps {
  item: ChatItem
  /** 生成中不给编辑（撤回会跟正在跑的那一轮打架）。 */
  canEdit: boolean
  /** 是不是最后一条用户消息（它的时间/操作常驻，历史消息 hover 才显示）。 */
  isLatestUser: boolean
  /** 指针正停在这一条上（历史消息的时间那排才显形）。 */
  revealed: boolean
  onEditFromHistory: (item: ChatItem) => void
  /** 点开消息里的图片（大图预览）。 */
  onPreviewImage: (src: string, alt: string) => void
}

/** 一条用户消息（气泡 + 时间 + 编辑）。 */
export const UserMessage = memo(function UserMessage({
  item,
  canEdit,
  isLatestUser,
  revealed,
  onEditFromHistory,
  onPreviewImage,
}: UserMessageProps) {
  const time = formatMessageClock(item.timestamp)
  const hasText = item.text.trim().length > 0
  /* 最新一条用户消息常驻；历史消息只在指针停在这一条上时才算"要画"。 */
  const reveal = useRowReveal(revealed || isLatestUser)
  return (
    <div
      className={`ai-msg ai-msg--user${isLatestUser ? ' ai-msg--latest' : ''}`}
      /* 右侧轮次轨道的落点：一轮从这句用户消息开始（`TurnRail` 按它跳转）。 */
      data-turn-anchor={item.id}
      /* 补历史时的滚动锚点：整条消息都要能被找到。 */
      data-msg-id={item.id}
    >
      {/* 照 DSH：图片先走一行独立的 attachment row，文字气泡在它**下面**，
          两者不再混在同一个圆角矩形里（用户 2026-10-19："图片和文字混合，
          要跟 dsh 一样，分开发送"）。 */}
      {item.images && item.images.length > 0 && (
        <div
          className={`ai-msg__attachments${
            item.images.length > 1 ? ' ai-msg__attachments--many' : ''
          }`}
        >
          {item.images.map((img, i) => {
            const src = `data:${img.mimeType};base64,${img.data}`
            const alt = `附件图片 ${i + 1}`
            return (
              <button
                key={i}
                type="button"
                className="ai-msg__image-btn"
                aria-label={`预览${alt}`}
                onClick={() => onPreviewImage(src, alt)}
              >
                <img className="ai-msg__image" src={src} alt={alt} />
              </button>
            )
          })}
        </div>
      )}
      {/* `@` 引用：用户挑的那几个对象，就在气泡上方一行。它同时是"模型拿到了哪个 id"
          的凭据 —— 只写 @名字 而不说是哪一条，出问题（名字改过 / 重名）时人是看不出来的。 */}
      {item.refs && item.refs.length > 0 && (
        <div className="ai-msg__refs">
          {item.refs.map((ref) => (
            <span key={`${ref.kind}:${ref.id}`} className="ai-msg__ref">
              {ref.kind === 'dataset' ? (
                <Database size={12} strokeWidth={1.8} aria-hidden="true" />
              ) : (
                <FileText size={12} strokeWidth={1.8} aria-hidden="true" />
              )}
              {refLabel(ref)}
            </span>
          ))}
        </div>
      )}
      {/* 没有文字就**不画**气泡 —— 否则纯图片消息会多出一颗空气泡。 */}
      {hasText && <div className="ai-msg__text">{item.text}</div>}
      {/* 末尾一行照 DSH：时间在左，复制 / 编辑都是 icon-only；编辑在最右。
       **不显示时里面一个子节点都没有**，只剩外框那 24px 的占位（见 `useRowReveal`）。 */}
      <div className="ai-msg__meta" data-meta-shown={reveal.shown ? 'true' : undefined}>
        {reveal.shown && (
          <>
            {time && (
              <time className="ai-msg__time" dateTime={new Date(item.timestamp ?? 0).toISOString()}>
                {time}
              </time>
            )}
            {item.text.trim().length > 0 && <CopyMessageButton text={item.text} />}
            {canEdit && (
              <button
                type="button"
                className="ai-msg__action"
                aria-label="编辑这条消息"
                data-tooltip="编辑"
                onClick={() => onEditFromHistory(item)}
              >
                <SquarePen size={13} strokeWidth={1.8} aria-hidden="true" />
              </button>
            )}
          </>
        )}
      </div>
    </div>
  )
})

interface AssistantMessageProps {
  item: ChatItem
  /**
   * 这一段正文。
   *
   * 一条消息可能被切成好几段（正文夹在工具之间，见 `transcriptFlow`）——
   * 过程行已经收进组里，这里只画正文。
   */
  text: string
  /** 这条消息的最后一段：错误 / 停止 / 本轮改动卡片挂这里。 */
  tail: boolean
  /** 这一条带轮末合计：动作行 / 用量 / 时间。 */
  footer: boolean
  error: boolean
  stopped: boolean
  /** 只有**最后一条**已经落进 transcript 的回答能"重新生成"。 */
  canRegenerate: boolean
  /**
   * 是不是**最新一轮**（这一轮之后还没有新的用户消息）。
   * 照 DSH：最新一轮的收尾动作常驻，历史轮 hover / 聚焦才露出来。
   */
  isLatestTurn: boolean
  /** 指针正停在这一条上（历史轮的动作行才显形）。 */
  revealed: boolean
  /** 最新一轮还在跑：轮末动作 / 改动卡片先不出现（DSH 跑完才给）。 */
  isTurnRunning: boolean
  /** 这一轮改过的画布组件（轮末「本轮改动」卡片）。 */
  turnChanges?: readonly PatchChangeView[]
  onRegenerate: () => void
  /** 从这一轮分叉出一段新对话（用户 2026-11-06）。不给 = 这枚按钮不可用。 */
  onBranch?: (itemIndex: number) => void
}

/** 一条助手消息的一段正文（过程行在 `ProcessGroup` 里）。 */
export const AssistantMessage = memo(function AssistantMessage({
  item,
  text,
  tail,
  footer,
  error,
  stopped,
  canRegenerate,
  isLatestTurn,
  revealed,
  isTurnRunning,
  turnChanges,
  onRegenerate,
  onBranch,
}: AssistantMessageProps) {
  const time = formatMessageClock(item.timestamp)
  const settled = !item.streaming && !isTurnRunning
  /* 最新一轮常驻；历史轮只在指针停在这一条上时才算"要画"。 */
  const reveal = useRowReveal(revealed || isLatestTurn)

  return (
    <div
      className={`ai-msg ai-msg--assistant${isLatestTurn ? ' ai-msg--latest-turn' : ''}`}
      data-msg-id={item.id}
      /* 有正文 = 这是一段"回复"：它上面留 12px（见 `.agent__turn` 的间距规则）。 */
      data-reply={text !== '' ? 'true' : undefined}
    >
      {text !== '' && (
        <div className="ai-msg__text">
          <MarkdownBody text={text} />
        </div>
      )}
      {error && item.error !== null && <ErrorRow raw={item.error} />}
      {stopped && <span className="ai-msg__stopped">已停止</span>}
      {/* 轮末的改动卡片（DSH 的 ChangedFiles 在 Eidon 里的对应物）：
          收尾正文与动作行之间，列这一轮改过的组件。跟动作行一样，**跑完才出现**。 */}
      {tail && settled && <TurnChangesCard changes={turnChanges} />}
      {/* 轮末动作行（照 DSH）：复制 · 重新生成 · 分支（暂未支持）· 用量 · 时间。
          只挂在**一轮的收尾消息**上（`turnUsage` 就在那一条），而且**跑完才出现**。
          历史轮不显示时这里只剩一个 28px 的空盒子 —— 一枚按钮都不进 DOM（见 `useRowReveal`）。 */}
      {footer && item.turnUsage && settled && (
        <div
          className="ai-msg__actions"
          data-actions-reveal={isLatestTurn ? 'always' : 'hover'}
          data-actions-shown={!isLatestTurn && reveal.shown ? 'true' : undefined}
        >
          {reveal.shown && (
            <>
              {/* 复制的是**整条答复**，不是这一段：一条消息可能被过程行切成几段。 */}
              {item.text.trim().length > 0 && (
                <CopyMessageButton text={item.text} variant="action" />
              )}
              {canRegenerate && (
                <button
                  type="button"
                  className="ai-msg__icon"
                  aria-label="重新生成"
                  data-tooltip="重新生成"
                  onClick={onRegenerate}
                >
                  <RefreshCw size={15} strokeWidth={1.8} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                className="ai-msg__icon"
                aria-label="分支"
                aria-disabled={onBranch ? undefined : 'true'}
                data-unavailable={onBranch ? undefined : ''}
                data-tooltip={onBranch ? '从这一轮分叉' : '分支暂未支持'}
                onClick={onBranch ? () => onBranch(item.index) : undefined}
              >
                <GitBranch size={15} strokeWidth={1.8} aria-hidden="true" />
              </button>
              {item.turnUsage.totalTokens > 0 && (
                <TurnUsagePill usage={item.turnUsage} onOpenChange={reveal.setUsageOpen} />
              )}
              {time && <span className="ai-msg__time">{time}</span>}
            </>
          )}
        </div>
      )}
    </div>
  )
})
