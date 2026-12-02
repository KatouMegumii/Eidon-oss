import { describe, it, expect, vi } from 'vitest'
import { render, act } from '@testing-library/react'
import { TravelingDots } from './TravelingDots'

describe('TravelingDots', () => {
  it('travels the filled dot across the three positions', () => {
    vi.useFakeTimers()
    const { container, unmount } = render(<TravelingDots />)
    const dots = () => container.querySelectorAll('.traveling-dots__dot')
    expect(dots().length).toBe(3)

    const activeIndex = () =>
      [...dots()].findIndex((d) => d.classList.contains('traveling-dots__dot--active'))

    expect(activeIndex()).toBe(0)
    act(() => vi.advanceTimersByTime(320))
    expect(activeIndex()).toBe(1)
    act(() => vi.advanceTimersByTime(320))
    expect(activeIndex()).toBe(2)
    act(() => vi.advanceTimersByTime(320))
    expect(activeIndex()).toBe(0)

    unmount()
    vi.useRealTimers()
  })
})
