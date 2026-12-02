import { useEffect, useState } from 'react'

/**
 * 空格 = 临时抓手（2026-10-22 G8：从 `PageCanvas` 那个 1,130 行的函数里抽出来）。
 *
 * 口径：按住空格光标变手、可以拖画布；**焦点在输入框里打字时不算**（否则文档里打不出空格）。
 * 松手/失焦一律回落 —— 这条是"按下开始、松开结束"的开关，不存在"粘住"的状态。
 */
export function useSpaceToPan(): boolean {
  const [spaceHeld, setSpaceHeld] = useState(false)

  useEffect(() => {
    const typing = () => /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName ?? '')
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !typing()) {
        e.preventDefault()
        setSpaceHeld(true)
      }
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceHeld(false)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  return spaceHeld
}
