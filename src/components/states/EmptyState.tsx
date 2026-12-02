import type { ReactNode } from 'react'
import { Inbox } from 'lucide-react'

interface EmptyStateProps {
  title: string
  description?: string
  icon?: ReactNode
  /** Primary CTA — the visual anchor that guides the user's next action
   *  when the page is empty (buttons live in the empty state, not in the
   *  page actions, while there is nothing to act on). */
  primaryAction?: ReactNode
  /** Optional secondary CTA (e.g. 查看使用帮助). */
  secondaryAction?: ReactNode
}

/**
 * Unified empty-state component for every top-level page (数据集 / 任务中心 /
 * 模板 / 首页). Layout, max width, spacing and icon size are all controlled
 * here so every empty page reads the same:
 *
 *     [ Icon ]        ← 48px rounded tile + 24px icon
 *      Title          ← 15px / 600
 *   Description       ← 13px secondary
 *  Primary CTA        ← optional
 *  Secondary CTA      ← optional
 *
 * Placement: vertically centered in the UPPER half of the available main
 * content area (not 50% absolute centering, not flush to the top) — the
 * content block keeps `padding-top: clamp(56px, 14vh, 160px)` so the visual
 * center lands around the upper third and breathes with window height.
 */
export function EmptyState({
  title,
  description,
  icon,
  primaryAction,
  secondaryAction,
}: EmptyStateProps) {
  return (
    <div className="empty-state">
      <div className="empty-state__tile">{icon ?? <Inbox size={24} strokeWidth={1.4} />}</div>
      <p className="empty-state__title">{title}</p>
      {description && <p className="empty-state__desc">{description}</p>}
      {(primaryAction || secondaryAction) && (
        <div className="empty-state__actions">
          {primaryAction}
          {secondaryAction}
        </div>
      )}
    </div>
  )
}
