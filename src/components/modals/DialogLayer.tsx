import { useEffect, useRef, type MouseEventHandler, type ReactNode, type RefObject } from 'react'
import { Dialog } from '@base-ui/react/dialog'

/**
 * 模态层的底层（2026-11-04 起换成 Base UI Dialog）：`Modal` / `ConfirmDialog` / `FieldFormatDialog`
 * 与建模里那几张卡（`flist` / `fcard` / `sqlpeek`）都经这里，不再各写遮罩、Esc 与焦点陷阱。
 *
 * - **结构**照旧是"遮罩 > 卡片"两层：遮罩是 Viewport（类由 `overlayClassName` 给），卡片是 Popup
 *   （`role="dialog"`）。两层都 portal 到 body；嵌套的层由 Base UI 挂进上一层的 portal 节点，
 *   按打开先后叠放 —— 所以所有模态层同一个 `--z-modal`，不再靠 `--z-modal-top` 往上垫。
 * - **关闭**只认 Esc 与点遮罩（`dismissible` 一个开关同时管住两种手势），嵌套时只有最上面那层响应。
 *   Esc 照旧在 window 上才算数：卡片里开着的下拉（`AnchoredLayer`，也在 document 上听 Esc）
 *   会先收起自己并截住这次按键，这一层就不跟着关。
 * - **焦点**：打开时给卡片本身（不是第一个按钮 —— 回车会直接点到它，踩过：改名框回车）；
 *   Tab 留在卡片里；关掉后回到打开前的位置。
 * - **挂哪儿**：默认 body（嵌套时挂上一层）；要吃某个作用域的样式时传 `container`（取色盘的删除确认挂产品根）。
 */
export function DialogLayer({
  overlayClassName = 'modal-overlay',
  className,
  onClose,
  dismissible = true,
  container,
  ariaLabel,
  ariaLabelledBy,
  onClick,
  children,
}: {
  /** 遮罩的类（`modal-overlay` / `dlg-overlay` / `fcard-overlay`） */
  overlayClassName?: string
  /** 卡片的类 */
  className: string
  onClose: () => void
  /** Esc 与点遮罩是否关掉这一层（默认 true）；提交中 / 不可中断时传 false */
  dismissible?: boolean
  /** portal 到哪个元素里（不传 = body，嵌套时 = 上一层） */
  container?: RefObject<HTMLElement | null> | HTMLElement | null
  ariaLabel?: string
  ariaLabelledBy?: string
  /** 卡片上的点击（原来内层 `stopPropagation` 的那几处照旧挡住冒泡） */
  onClick?: MouseEventHandler<HTMLDivElement>
  children: ReactNode
}) {
  const popupRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  /** Base UI 认下的那一次 Esc：等它冒泡到 window、没被别人截住才关。 */
  const pendingEscape = useRef<Event | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e !== pendingEscape.current) return
      pendingEscape.current = null
      onCloseRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <Dialog.Root
      open
      onOpenChange={(next, details) => {
        if (next) return
        // 开合由调用方的状态说了算：这里只把认可的手势转成 onClose，Base UI 自己不关
        details.cancel()
        if (details.reason === 'escape-key') {
          // 放它继续冒泡：document 上晚注册的下拉 / 菜单要先收自己（见上面 window 那条）；
          // 不可关时也不截住，跟原来"这一层不听 Esc"一样
          details.allowPropagation()
          if (dismissible) pendingEscape.current = details.event
        } else if (details.reason === 'outside-press' && dismissible) {
          onClose()
        }
      }}
    >
      <Dialog.Portal container={container ?? undefined}>
        <Dialog.Viewport className={overlayClassName}>
          <Dialog.Popup
            ref={popupRef}
            className={className}
            initialFocus={popupRef}
            aria-modal="true"
            aria-label={ariaLabel}
            aria-labelledby={ariaLabelledBy}
            onClick={onClick}
          >
            {children}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
