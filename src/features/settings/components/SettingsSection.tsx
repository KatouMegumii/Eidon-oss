import { useId, type ReactNode } from 'react'
import { Plus } from 'lucide-react'
import { IconButton } from '../../../components/controls/IconButton'

/**
 * 设置页的一块（用量 / 账户 / 模型 / 数据）：标题 + 右侧一个动作 + 内容。
 *
 * 一处定义块的层级：块标题比卡内的分组标题大一档，块与块之间留足距离 —— 分块靠版式，
 * 不靠说明文字。`h2` 带 `aria-labelledby`，用户、测试、智能体都按标题找到这一块。
 */
export function SettingsSection({
  title,
  action,
  children,
}: {
  title: string
  action?: ReactNode
  children: ReactNode
}) {
  const id = useId()
  return (
    <section className="settings-block" aria-labelledby={id}>
      <div className="settings-block__head">
        <h2 className="settings-block__title" id={id}>
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  )
}

/** 块标题右侧的「添加」。 */
export function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <IconButton
      label={label}
      hideTitle
      data-tooltip={label}
      className="settings-block__add"
      onClick={onClick}
    >
      <Plus size={16} aria-hidden="true" />
    </IconButton>
  )
}

/** 空列表：一整行就是「添加」本身，不另写引导句。 */
export function EmptyAddRow({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <div className="ap-rows">
      <button type="button" className="settings-empty-add" onClick={onClick}>
        <Plus size={14} aria-hidden="true" />
        {label}
      </button>
    </div>
  )
}
