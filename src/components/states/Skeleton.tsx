import type { CSSProperties } from 'react'

/** A pulsing placeholder block used by skeleton screens.
 *  Fills whatever geometry its className/style provide. Hidden from AT. */
export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <span
      className={`skeleton${className ? ` ${className}` : ''}`}
      style={style}
      aria-hidden="true"
    />
  )
}
