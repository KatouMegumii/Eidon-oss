import { useEffect, type RefObject } from 'react'
import { CanvasShortcutId } from '../../lib/shortcuts/registry'
import { comboMatches, resolveShortcut, useEditorSettings } from '../../lib/editor/editorSettings'
import { isMac } from '../../lib/platform'
import type { PageLayout, PageNode } from '../../lib/pageLayoutApi'

/**
 * 画布上的键盘策略（2026-10-22 G8：从 `PageEditorPage` 那个 1,300 行的函数里抽出来）。
 *
 * 为什么值得单独一个文件：这里是"按作用域解析快捷键 + 逐条分派"的**唯一**实现，
 * 而它原来埋在组件最深处 —— 想确认"Esc 在预览里该退出、编辑态该先回上一层"，
 * 得先滚过九百行。抽成 hook 后，组件里只剩一次调用，键位表与分派逻辑在一块儿。
 *
 * 三条硬约束（原样保留）：
 * ① 键位**现读 store 再解析**（不在闭包里缓存）—— 设置里改键要当场生效；
 * ② `typing`（焦点在输入框里）时只放行保存/撤销/重做，其余一律不抢；
 * ③ `preview` 在依赖里：Esc 在预览里是"退出预览"，慢一拍会读到旧闭包。
 */
export interface CanvasKeyboardOptions {
  layoutRef: RefObject<PageLayout | null>
  selection: string[]
  clipboardLength: number
  preview: boolean
  setSelection: (ids: string[] | ((prev: string[]) => string[])) => void
  setTool: (tool: 'select' | 'hand') => void
  setPreview: (on: boolean) => void
  notify: (level: 'error', title: string, detail?: string) => void
  saveNow: () => Promise<void>
  undo: () => void
  redo: () => void
  commitEdit: (next: PageNode[]) => void
  duplicateSelection: () => void
  copySelection: () => void
  pasteClipboard: () => void
  groupSelection: () => void
  ungroupSelection: () => void
  regroupSelection: () => void
}

export function useCanvasKeyboard(options: CanvasKeyboardOptions) {
  const {
    layoutRef,
    selection,
    clipboardLength,
    preview,
    setSelection,
    setTool,
    setPreview,
    notify,
    saveNow,
    undo,
    redo,
    commitEdit,
    duplicateSelection,
    copySelection,
    pasteClipboard,
    groupSelection,
    ungroupSelection,
    regroupSelection,
  } = options

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName ?? '')
      const meta = e.metaKey || e.ctrlKey
      /**
       * 键位一律**现读 store 再解析**（`resolveShortcut`），不在闭包里缓存：
       * 设置里改了键要**当场生效**，而这个 handler 挂在 window 上、闭包可能过期
       * （用户 2026-10-10："每个都可以搜索，改键，然后能够在 ide / 编辑界面反显修改后的快捷键"）。
       */
      const bindings = useEditorSettings.getState().keybindings
      const hit = (id: CanvasShortcutId) =>
        comboMatches(resolveShortcut('canvas', id, bindings, isMac), e)
      if (hit('save')) {
        e.preventDefault()
        void saveNow()
        return
      }
      if (hit('undo')) {
        e.preventDefault()
        undo()
        return
      }
      if (hit('redo')) {
        e.preventDefault()
        redo()
        return
      }
      if (typing) return
      const cur = layoutRef.current
      const sel = cur?.nodes.find((n) => n.id === selection[0]) ?? null
      if (hit('selectAll')) {
        e.preventDefault()
        setSelection((cur?.nodes ?? []).filter((n) => !n.hidden).map((n) => n.id))
        return
      }
      if (hit('duplicate')) {
        e.preventDefault()
        duplicateSelection()
        return
      }
      if (hit('copy')) {
        copySelection()
        return
      }
      if (hit('paste')) {
        if (clipboardLength === 0) return
        e.preventDefault()
        pasteClipboard()
        return
      }
      // 组合三条（2026-10-13 补全）：跟右键菜单同一个入口函数（One Action, One Place）。
      // 「取消组合」放在「组合」**前面**判：⇧⌘⌥G 同时命中 group 的"⌘⌥G"（组合键匹配只看
      // 要求的修饰位，多按的 ⇧ 不拦），顺序反了会先成组、取消不掉。
      if (hit('ungroup')) {
        e.preventDefault()
        ungroupSelection()
        return
      }
      if (hit('group')) {
        e.preventDefault()
        groupSelection()
        return
      }
      if (hit('regroup')) {
        e.preventDefault()
        regroupSelection()
        return
      }
      if (hit('exitPreview')) {
        // 预览里 Esc = 退出预览（设计稿就是这么写的）
        if (preview) {
          setPreview(false)
          return
        }
        /**
         * 编辑态：Esc **先往上一层**，到顶了才清空选中 —— 复刻 PowerPoint / Figma
         * （Figma 的 `Shift+Enter` 是"选父级"；PowerPoint 直接 Esc 出组）。钻进去选了
         * 子层之后，Esc 回到它所属的组合，再按一下才清空。
         */
        const cur = layoutRef.current
        const one = selection.length === 1 ? cur?.nodes.find((n) => n.id === selection[0]) : null
        if (one?.group_id) {
          setSelection([one.group_id])
          return
        }
        setSelection([])
        return
      }
      if (!meta && !e.altKey) {
        if (hit('toolSelect')) setTool('select')
        if (hit('toolHand')) setTool('hand')
      }
      // 删除：默认键是 Delete，但 Backspace 一直是等价的，所以两个都认
      const del = hit('delete') || e.key === 'Backspace'
      if (del && sel && cur) {
        e.preventDefault()
        const removable = cur.nodes.filter((n) => selection.includes(n.id) && !n.locked)
        if (removable.length === 0) {
          notify('error', '请先解锁组件', '锁定的组件不会被删除')
          return
        }
        commitEdit(cur.nodes.filter((n) => !removable.some((r) => r.id === n.id)))
        setSelection([])
        return
      }
      if (!sel || !cur) return
      // 方向键：1px（按住 Shift 10px）—— 网格布局那套"挪一整列/一整行"已随模式收掉
      const step = e.shiftKey ? 10 : 1
      const stepX = step
      const stepY = step
      const delta: Record<string, [number, number]> = {
        ArrowLeft: [-stepX, 0],
        ArrowRight: [stepX, 0],
        ArrowUp: [0, -stepY],
        ArrowDown: [0, stepY],
      }
      const d = delta[e.key]
      if (!d) return
      e.preventDefault()
      const moving = new Set(selection.length ? selection : [sel.id])
      const picked = cur.nodes.filter((n) => moving.has(n.id) && !n.hidden && !n.locked)
      if (picked.length === 0) return
      const next = cur.nodes.map((n) => {
        if (!picked.some((p) => p.id === n.id)) return n
        return { ...n, x: Math.max(0, n.x + d[0]), y: Math.max(0, n.y + d[1]) }
      })
      commitEdit(next)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // `preview` 也列进来：Esc 在预览里是"退出预览"（读的是当前值，不能拿旧闭包）
  }, [
    clipboardLength,
    layoutRef,
    setPreview,
    setSelection,
    setTool,
    commitEdit,
    copySelection,
    duplicateSelection,
    groupSelection,
    notify,
    pasteClipboard,
    preview,
    redo,
    regroupSelection,
    saveNow,
    selection,
    undo,
    ungroupSelection,
  ])
}
