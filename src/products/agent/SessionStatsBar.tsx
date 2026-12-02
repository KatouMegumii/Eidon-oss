/**
 * 输入卡下方那条**会话统计**（照 DSH 的 StatsPills + ContextMeter，用户 2026-10-20）：
 *
 *   1 轮 67 步 · 243 tok/s      6.9M tok · 缓存命中 98%      ◔ 16%
 *
 * 三个读数各是一个按钮，点开弹一张小卡片（样式与内容照 DSH）：
 *   · 会话统计：模型用时 / 工具调用用时 / 首 token 平均 / 输出速度；
 *   · Token 用量：缓存命中、未缓存输入、缓存读取、缓存写入、输出（精确到个位）；
 *   · 上下文已用：圆环 + 百分比，卡片里是「~已用 / 窗口」与一条占用条。
 *
 * 唯一按用户要求偏离 DSH 的：**圆环的已用部分是蓝色**（DSH 是深灰）。
 * 数字全部从 transcript 折出来（见 `lib/ai/sessionStats.ts`），量不到的整项省略，
 * 不编数字 —— 这与 DSH 的降级规则一致。
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Database, Gauge } from 'lucide-react'
import type { ChatItem } from '../../lib/ai/transcript'
import type { ContextComposition } from '../../lib/ai/contextComposition'
import { Popover } from '../../components/controls/Popover'
import { Skeleton } from '../../components/states/Skeleton'
import {
  deriveContextBreakdown,
  deriveContextOccupancy,
  deriveLastPromptTokens,
  deriveSessionStats,
  deriveSessionUsage,
  formatCompactDuration,
  formatCompactTokens,
  formatExactTokens,
  formatTokensPerSecond,
  sessionAverageTtft,
  sessionTokensPerSecond,
} from '../../lib/ai/sessionStats'

/** 圆环几何：14px 视框、2px 描边（DSH 同）。 */
const RING_RADIUS = 5.5
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

export interface SessionStatsBarProps {
  items: readonly ChatItem[]
  /** 上下文窗口（按模型名解析，见 `contextWindowForModel`）。 */
  contextWindow: number
  /** 最近一次请求的上下文构成（系统 / 工具 / 对话的估算）；没有就退化成一条。 */
  composition?: ContextComposition | null
  /** 窄对话：只留 token 用量（含缓存命中）+ 上下文，去掉「N 轮 N 步 · tok/s」（2026-11-06）。 */
  compact?: boolean
  /**
   * 正在读历史（换会话 / 进四栏那一趟）：这一行画**框架**（用户 2026-11-19：
   * "下面的那个条也做成框架的"）。读数还没到，空着会让输入卡下面看着缺一块。
   */
  loading?: boolean
}

interface PillProps {
  icon: ReactNode
  /** 触发器上显示的内容（可能含多个片段与分隔点）。 */
  children: ReactNode
  /** 无障碍名（整句读数）。 */
  ariaLabel: string
  /** 卡片标题（等于 DSH 的 `stats.dialog.title` / `usageTitle`）。 */
  title: string
  /** 标题右侧的精确数值（只有 Token 用量有）。 */
  titleValue?: string
  /** 触发器上的悬浮说明（DSH 只给上下文那枚挂了 tooltip）。 */
  tooltip?: string
  panelClassName?: string
  /** 卡片内容。 */
  childrenPanel: ReactNode
}

/**
 * 一枚读数按钮 + 它自己的小卡片。
 *
 * 卡片走 `Popover`（portal 到 body，定位 / 点外面 / Esc 都在原语里）：它是一块 Level-2 浮层，
 * **高于对话正文、低于各种菜单与模态**（层级类 `.ai-stats__panel-layer` = `--z-float`）。
 * 原来那张卡片就地 absolute、夹在吸底输入卡的层叠上下文里 —— 正文滚过去会压在它上面
 * （用户 2026-11-06 的截图），宽度也得自己量着左移；现在这两件事都归原语。
 */
function StatPill({
  icon,
  children,
  ariaLabel,
  title,
  titleValue,
  tooltip,
  panelClassName,
  childrenPanel,
}: PillProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLSpanElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  /**
   * 点外面 / Esc 关卡片。
   *
   * 定位与层级归 `Popover`（Base UI），但这一行按设计**不抢焦点**（焦点留在触发器上）：
   * Base UI 自己的 Esc / 点外面在"焦点不在浮层里、卡片又 portal 到 body"时并不可靠，
   * 所以关闭的两条意图照旧自己挂（原来那版如此，2026-11-06 收口时保留）。
   */
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element | null
      if (target && (rootRef.current?.contains(target) || target.closest('.ai-stats__panel')))
        return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <span className="ai-stats__pill" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="ai-stats__trigger"
        aria-label={ariaLabel}
        data-tooltip={open ? undefined : tooltip}
        // 这一行贴着窗口底：说明朝上长
        data-tooltip-side="top"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {icon}
        {children}
      </button>
      <Popover
        anchorRef={triggerRef}
        open={open}
        onClose={() => setOpen(false)}
        side="above"
        align="start"
        layerClassName="ai-stats__panel-layer"
        minWidth="min(300px, calc(100vw - 24px))"
        className={`ai-stats__panel${panelClassName ? ` ${panelClassName}` : ''}`}
        ariaLabel={title}
      >
        <div className="ai-stats__title">
          <span className="ai-stats__title-label">
            {icon}
            {title}
          </span>
          {titleValue !== undefined && <span className="ai-stats__title-value">{titleValue}</span>}
        </div>
        <div className="ai-stats__rule" aria-hidden="true" />
        {childrenPanel}
      </Popover>
    </span>
  )
}

/** 分隔点（DSH 的 `sep`：`·` 两边各 6px）。 */
function Sep() {
  return (
    <span className="ai-stats__sep" aria-hidden="true">
      ·
    </span>
  )
}

export const SessionStatsBar = memo(function SessionStatsBar({
  items,
  contextWindow,
  composition = null,
  compact = false,
  loading = false,
}: SessionStatsBarProps) {
  const stats = useMemo(() => deriveSessionStats(items), [items])
  const usage = useMemo(() => deriveSessionUsage(items), [items])
  const context = useMemo(
    () => deriveContextOccupancy(items, contextWindow),
    [items, contextWindow],
  )
  const breakdown = useMemo(
    () => deriveContextBreakdown(composition, deriveLastPromptTokens(items)),
    [composition, items],
  )
  const speed = sessionTokensPerSecond(stats)
  const ttft = sessionAverageTtft(stats)

  /**
   * 一句对话都还没有、也没有用量与上下文读数时，这一行**仍然渲染**（空着）。
   *
   * 为什么不像 DSH 那样直接 `return null`：Eidon 的输入卡座子在滚动容器里，座子高度
   * 一变整屏内容就跟着位移。新会话开始生成时，轮/步、token、上下文是**陆续**出现的，
   * 每出现一项就把卡顶一下 —— 用户 2026-10-20："整个前端会抖动"。
   * 所以高度先占住（CSS `min-height: 22px`），读数出现时只换内容、不改布局。
   */
  const empty = stats.steps === 0 && usage.total === 0 && context === null

  if (loading) {
    return (
      <div className="ai-stats" role="status" aria-label="会话统计载入中">
        {!compact && <Skeleton className="skel-stat" style={{ width: 88 }} />}
        <Skeleton className="skel-stat" style={{ width: 118 }} />
        <Skeleton className="skel-stat" style={{ width: 44 }} />
      </div>
    )
  }

  const counts = `${stats.turns} 轮 ${stats.steps} 步`
  const speedText = speed === null ? null : `${formatTokensPerSecond(speed)} tok/s`

  const usageTotalText = `${formatCompactTokens(usage.total)} tok`
  const cacheHitText = usage.cacheHitPercent === null ? null : `缓存命中 ${usage.cacheHitPercent}%`

  return (
    <div
      className="ai-stats"
      data-empty={empty ? '' : undefined}
      {...(empty ? {} : { role: 'group', 'aria-label': '会话统计' })}
    >
      {!empty && (
        <>
          <div className="ai-stats__group">
            {/* 窄对话里不出现：这一枚是"这一轮跑了多久"的过程读数，
                空间不够时先让它走（token 与上下文是回头还要看的两项）。 */}
            {!compact && stats.steps > 0 && (
              <StatPill
                icon={<Gauge size={14} aria-hidden="true" />}
                ariaLabel={speedText === null ? counts : `${counts} · ${speedText}`}
                title="会话统计"
                childrenPanel={
                  <dl className="ai-stats__details">
                    {stats.llmMs > 0 && (
                      <>
                        <dt>模型用时</dt>
                        <dd>{formatCompactDuration(stats.llmMs)}</dd>
                      </>
                    )}
                    {stats.toolMs > 0 && (
                      <>
                        <dt>工具调用用时</dt>
                        <dd>{formatCompactDuration(stats.toolMs)}</dd>
                      </>
                    )}
                    {ttft !== null && (
                      <>
                        <dt>首 token 平均（TTFT）</dt>
                        <dd>{formatCompactDuration(ttft)}</dd>
                      </>
                    )}
                    {speed !== null && (
                      <>
                        <dt>输出速度（TPS）</dt>
                        <dd>{formatTokensPerSecond(speed)} tok/s</dd>
                      </>
                    )}
                  </dl>
                }
              >
                <span>{counts}</span>
                {speedText !== null && (
                  <>
                    <Sep />
                    <span>{speedText}</span>
                  </>
                )}
              </StatPill>
            )}

            {usage.total > 0 && (
              <StatPill
                icon={<Database size={14} aria-hidden="true" />}
                ariaLabel={
                  cacheHitText === null ? usageTotalText : `${usageTotalText} · ${cacheHitText}`
                }
                title="Token 用量"
                titleValue={`${formatExactTokens(usage.total)} tok`}
                childrenPanel={
                  <dl className="ai-stats__details">
                    {usage.cacheHitPercent !== null && (
                      <>
                        <dt>缓存命中</dt>
                        <dd>{usage.cacheHitPercent}%</dd>
                      </>
                    )}
                    <dt>未缓存输入</dt>
                    <dd>{formatExactTokens(usage.uncachedInput)} tok</dd>
                    <dt>缓存读取</dt>
                    <dd>{formatExactTokens(usage.cacheRead)} tok</dd>
                    {usage.cacheWrite !== 0 && (
                      <>
                        <dt>缓存写入</dt>
                        <dd>{formatExactTokens(usage.cacheWrite)} tok</dd>
                      </>
                    )}
                    <dt>输出</dt>
                    <dd>{formatExactTokens(usage.output)} tok</dd>
                  </dl>
                }
              >
                <span>{usageTotalText}</span>
                {cacheHitText !== null && (
                  <>
                    <Sep />
                    <span>{cacheHitText}</span>
                  </>
                )}
              </StatPill>
            )}
          </div>

          {context !== null && (
            <span className="ai-stats__context">
              <StatPill
                icon={
                  <svg
                    className="ai-stats__ring"
                    viewBox="0 0 14 14"
                    width="14"
                    height="14"
                    aria-hidden="true"
                  >
                    <circle className="ai-stats__ring-track" cx="7" cy="7" r={RING_RADIUS} />
                    <circle
                      className="ai-stats__ring-fill"
                      cx="7"
                      cy="7"
                      r={RING_RADIUS}
                      strokeDasharray={`${
                        (RING_CIRCUMFERENCE * context.percent) / 100
                      } ${RING_CIRCUMFERENCE}`}
                      transform="rotate(-90 7 7)"
                    />
                  </svg>
                }
                ariaLabel={`上下文已用 ${context.percent}%`}
                title="上下文已用"
                tooltip={`上下文已用 ${context.percent}%`}
                panelClassName="ai-stats__panel--context"
                childrenPanel={
                  <>
                    <div className="ai-stats__ctx-head">
                      <span className="ai-stats__ctx-headline">上下文已用</span>
                      <span className="ai-stats__ctx-percent">{context.percent}%</span>
                      <span className="ai-stats__ctx-figures">
                        ~{formatCompactTokens(context.usedTokens)} /{' '}
                        {formatCompactTokens(context.contextWindow)}
                      </span>
                    </div>
                    <div className="ai-stats__ctx-bar">
                      {breakdown === null ? (
                        <div
                          className="ai-stats__ctx-segment"
                          style={{ width: `${context.percent}%` }}
                        />
                      ) : (
                        breakdown.map((row) => (
                          <div
                            key={row.key}
                            className={`ai-stats__ctx-segment ai-stats__ctx-segment--${row.key}`}
                            style={{ width: `${context.percent * row.share}%` }}
                          />
                        ))
                      )}
                    </div>
                    {breakdown !== null && (
                      <dl className="ai-stats__ctx-rows">
                        {breakdown.map((row) => (
                          <div className="ai-stats__ctx-row" key={row.key}>
                            <dt>
                              <span
                                className={`ai-stats__swatch ai-stats__swatch--${row.key}`}
                                aria-hidden="true"
                              />
                              {row.label}
                            </dt>
                            <dd>~{formatCompactTokens(row.tokens)}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </>
                }
              >
                <span>{context.percent}%</span>
              </StatPill>
            </span>
          )}
        </>
      )}
    </div>
  )
})
