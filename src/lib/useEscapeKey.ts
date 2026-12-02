import { useEffect, useRef } from 'react'

/**
 * Esc 键监听。
 *
 * 回调走 ref：挂载时只绑一次，读到的却永远是最新那次 render 的闭包 ——
 * 否则（把 handler 放进依赖里）每敲一个字都重绑一次，而且监听器里读到的是旧 state。
 * 本仓轨迹面板用它实现"先清时间线选区、再关详情"。
 */
export function useEscapeKey(onEscape: () => void): void {
  const handler = useRef(onEscape)
  handler.current = onEscape

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') handler.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
