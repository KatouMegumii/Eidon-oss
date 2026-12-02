import { useEffect, useState } from 'react'

/**
 * Three-dot loader — the filled dot travels ●○○ → ○●○ → ○○● → repeat. The swap
 * is atomic (no cross-fade) so you never see two filled dots at once. Honors
 * prefers-reduced-motion by freezing on the first dot.
 */
export function TravelingDots() {
  const [active, setActive] = useState(0)

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const id = setInterval(() => setActive((a) => (a + 1) % 3), 320)
    return () => clearInterval(id)
  }, [])

  return (
    <div className="traveling-dots" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className={`traveling-dots__dot${i === active ? ' traveling-dots__dot--active' : ''}`}
        />
      ))}
    </div>
  )
}
