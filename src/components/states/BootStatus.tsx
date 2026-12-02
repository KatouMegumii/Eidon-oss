import { useBootStore } from '../../store/bootStore'

/**
 * The startup stage currently in flight, rendered with the shared 流光 sweep
 * (`.shimmer-text`) so progress reads the same everywhere.
 *
 * Renders nothing once startup settles. Deliberately a plain inline element:
 * startup is background work and must not block the UI.
 */
export function BootStatus({ className }: { className?: string }) {
  const stage = useBootStore((s) => s.active[0])
  if (!stage) return null
  return (
    <span
      className={`boot-status shimmer-text${className ? ` ${className}` : ''}`}
      role="status"
      aria-live="polite"
    >
      {stage.label}…
    </span>
  )
}
