import { useLayoutEffect, useRef, useState } from 'react'

/**
 * 二级菜单（side menu）的落位：默认贴在父行右边展开，**右边放不下就翻到左边**，
 * 下边放不下就整体上移 —— 永远留在视口里。
 *
 * 2026-11-10 从 `CanvasContextMenu` 抽出来：「右键菜单的子菜单」与「网格步长的档位菜单」共用一份。
 * 用法是**子菜单自己的组件里**调它（挂载即量一次），不然外层一直挂着、钩子根本不知道菜单什么时候开：
 *
 * ```tsx
 * function SubMenu() {
 *   const { ref, flipLeft, shiftY } = useSubmenuPlacement()
 *   return <div ref={ref} className={`context-submenu${flipLeft ? ' context-submenu--left' : ''}`}
 *               style={shiftY ? { marginTop: shiftY } : undefined} />
 * }
 * ```
 *
 * jsdom 量不到几何（全 0）→ 不翻不挪，测试里恒为默认位置。
 */
export const SUBMENU_EDGE = 8

export function useSubmenuPlacement() {
  const ref = useRef<HTMLDivElement | null>(null)
  const [flipLeft, setFlipLeft] = useState(false)
  const [shiftY, setShiftY] = useState(0)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    if (r.right > window.innerWidth - SUBMENU_EDGE) setFlipLeft(true)
    if (r.bottom > window.innerHeight - SUBMENU_EDGE) {
      setShiftY(Math.min(0, window.innerHeight - SUBMENU_EDGE - r.bottom))
    }
  }, [])

  return { ref, flipLeft, shiftY }
}
