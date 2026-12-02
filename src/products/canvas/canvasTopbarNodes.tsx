import type { ReactNode } from 'react'
import { Download, Eye, EyeOff, Save } from 'lucide-react'
import { ContextNameChip } from '../../components/controls/ContextNameChip'
import type { CanvasPage } from '../../lib/pageApi'

/**
 * 页面编辑器顶栏那两块的**节点本体**（2026-11-06 起单独一个文件）。
 *
 * 1. **动作**（右上）：预览（**开关**：开着时换闭眼图标 + 点亮 + 提示"退出预览"）/ 导出（未接）/
 *    保存（有未存改动时带一个点）/ 删除页面。
 *    撤销/重做**不在这里** —— 它们是画布动作，在设计稿里属于画布工具栏那一条。
 * 2. **上下文**（标题）：页面名做成可点改名的 chip，改完弹二次确认。
 */
export interface CanvasTopbarProps {
  preview: boolean
  setPreview: (on: boolean) => void
  clearSelection: () => void
  saveError: string | null
  dirty: boolean
  saveNow: () => void
  page: CanvasPage | null
  renaming: boolean
  setRenaming: (on: boolean) => void
  setConfirmingRename: (name: string | null) => void
}

/**
 * 顶栏那两块的**节点本体**（不注入）。
 *
 * 路由模式下由 `CanvasTopbar` 注入外壳顶栏；「侧栏 | 对话 | 编辑器 | 产物」四栏那一屏里
 * 顶栏让给了各栏的栏头，于是同一份节点直接摆进编辑器栏头（`CanvasInlineTopbar`）——
 * 页面名 + 预览 / 导出 / 保存 / 删除只有一份实现，不会两处各写一套。
 */
export function canvasTopbarNodes({
  preview,
  setPreview,
  clearSelection,
  saveError,
  dirty,
  saveNow,
  page,
  renaming,
  setRenaming,
  setConfirmingRename,
}: CanvasTopbarProps): { context: ReactNode; actions: ReactNode } {
  const actions = (
    <>
      {/* 预览是开关，就要长得像开关：进预览后换闭眼图标 + 点亮，提示语改成"退出预览"
          （用户 2026-10-10："现在这个完全没有引导用户再点一次退出"）。 */}
      <button
        className={`topbar-icon-btn${preview ? ' topbar-icon-btn--on' : ''}`}
        data-tooltip={preview ? '退出预览' : '预览'}
        aria-label={preview ? '退出预览' : '预览'}
        aria-pressed={preview}
        onClick={() => {
          setPreview(!preview)
          clearSelection()
        }}
      >
        {preview ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
      <button className="topbar-icon-btn" data-tooltip="导出" aria-label="导出" disabled>
        <Download size={16} />
      </button>
      <button
        className="topbar-icon-btn"
        data-tooltip={saveError ? `保存失败：${saveError}` : '保存'}
        aria-label="保存"
        onClick={saveNow}
      >
        <Save size={16} />
        {dirty && <span className="topbar-icon-btn__dot" aria-hidden="true" />}
      </button>
    </>
  )

  const context = page ? (
    <ContextNameChip
      name={page.name}
      renaming={renaming}
      ariaLabel="页面名称"
      onStartRename={() => setRenaming(true)}
      onCancelRename={() => setRenaming(false)}
      onSubmitRename={(name) => {
        const trimmed = name.trim()
        if (!trimmed || trimmed === page.name) {
          setRenaming(false)
          return
        }
        setConfirmingRename(name)
      }}
    />
  ) : null

  return { context, actions }
}
