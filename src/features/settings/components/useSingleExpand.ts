import { useState } from 'react'

/** 一个列表里一次只展开一行：点同一行收起，点另一行换过去。 */
export function useSingleExpand() {
  const [openId, setOpenId] = useState<string | null>(null)
  return {
    isOpen: (id: string) => openId === id,
    toggle: (id: string) => setOpenId((cur) => (cur === id ? null : id)),
    /** 直接展开某一行（「定位到已有的那一行」用） */
    open: (id: string) => setOpenId(id),
  }
}

/**
 * 把某一行滚进视野并把焦点给它（新增时选了已连接的单例插件 → 定位到它那一行）。
 * 等这一帧渲染完再找：展开是刚刚才设的。
 */
export function locateRow(rowKey: string): void {
  requestAnimationFrame(() => {
    // 按 dataset 比对，不拼选择器：键里可能有引号或冒号（`plugin:my-source`）
    const row = [...document.querySelectorAll<HTMLElement>('[data-row-key]')].find(
      (el) => el.dataset['rowKey'] === rowKey,
    )
    if (!row) return
    row.scrollIntoView?.({ block: 'nearest' })
    row.querySelector<HTMLElement>('.id-row__main--toggle, button')?.focus()
  })
}
