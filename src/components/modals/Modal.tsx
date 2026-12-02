import { useId, type RefObject } from 'react'
import { X } from 'lucide-react'
import { DialogLayer } from './DialogLayer'

interface ModalProps {
  title?: string
  onClose: () => void
  children: React.ReactNode
  /**
   * 只出「遮罩 + 容器 + role/Esc」，不渲染 header/body。
   *
   * 给那些自己已经有 header / toolbar / footer 的壳用（使用情况、创建数据集向导、
   * 模型清单）；它们要的是同一份关闭语义，不是同一套标题结构。
   */
  bare?: boolean
  /** 容器类名；默认 `modal`。独立壳（如 `.models-modal`）用它替换。 */
  containerClassName?: string
  /** Extra class on the .modal container (e.g. a fixed-height picker). */
  className?: string
  /**
   * Extra class on the `.modal__body` wrapper。
   *
   * 用途很具体：某些弹窗的正文自己就是一套 flex 布局（`add-dataset-preview-modal__body`），
   * 换成本组件时若不能带类名，那一层样式就静默失效（会变样）。
   */
  bodyClassName?: string
  /** Optional icon rendered left of the title text. */
  icon?: React.ReactNode
  /**
   * 有它就用 `aria-label`（字符串标题），否则用 `aria-labelledby` 指向标题节点。
   * 手写壳迁过来时用这个，免得多包一层 span 去挂 id。
   */
  ariaLabel?: string
  /** 提交中不许关（✕ 与 Esc 一起停）。 */
  closeDisabled?: boolean
  /**
   * Esc 是否关掉这一层（默认 true）。
   *
   * 两处需要关掉它：① 这一层上面还盖着另一层 Modal（Esc 该归最上层，否则一次按键两层全关）；
   * ② 正在提交/不可中断（那时连遮罩点击都不该关）。
   */
  closeOnEsc?: boolean
  /**
   * portal 到哪个元素里（不传 = body；开在另一层弹窗里时 = 那一层）。
   * 要吃某个作用域的样式时才传（取色盘的删除确认挂产品根）。
   */
  container?: RefObject<HTMLElement | null> | HTMLElement | null
}

export function Modal({
  title = '',
  onClose,
  children,
  bare = false,
  containerClassName = 'modal',
  className,
  bodyClassName,
  icon,
  ariaLabel,
  closeDisabled = false,
  closeOnEsc = true,
  container,
}: ModalProps) {
  /**
   * 标题的 id 用 `useId()`，**不能写死**：这个 Modal 会嵌套（引用数据集弹窗里再开"预览"层），
   * 写死 `id="modal-title"` 时两个实例撞 id，`aria-labelledby` 会指到外层那个标题上。
   */
  const titleId = useId()
  const containerClass = `${containerClassName}${className ? ` ${className}` : ''}`

  // 遮罩、Esc / 点遮罩（`closeOnEsc=false` 让两种手势一起交给上一层）、焦点进出都在 `DialogLayer`
  if (bare) {
    return (
      <DialogLayer
        className={containerClass}
        onClose={onClose}
        dismissible={closeOnEsc}
        container={container}
        ariaLabel={ariaLabel ?? title}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </DialogLayer>
    )
  }

  return (
    <DialogLayer
      className={containerClass}
      onClose={onClose}
      dismissible={closeOnEsc}
      container={container}
      ariaLabelledBy={ariaLabel ? undefined : titleId}
      ariaLabel={ariaLabel}
    >
      <div className="modal__header">
        <span id={titleId} className="modal__title">
          {icon && <span className="modal__title-icon">{icon}</span>}
          {title}
        </span>
        <button
          type="button"
          className="modal__close"
          onClick={onClose}
          aria-label="关闭"
          disabled={closeDisabled}
        >
          {/* 关闭按钮统一用 lucide `X`（13px 描边）：原来这里是 `✕` 文字，字形与字重随字体走，
              与核对卡那个 `<X size={13}/>` 不是同一枚图标（用户："关闭按钮能不能共享件也用 lucide X"）。 */}
          <X size={13} aria-hidden="true" />
        </button>
      </div>
      <div className={bodyClassName ? `modal__body ${bodyClassName}` : 'modal__body'}>
        {children}
      </div>
    </DialogLayer>
  )
}
