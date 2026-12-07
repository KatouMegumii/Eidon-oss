import { avatarInitials, avatarTone } from '../lib/profileAvatar'

/**
 * 本机资料的首字母头像（OS-05）。尺寸由调用方的类决定（侧栏 24、设置页的身份行 32）；
 * 配色由 `data-tone` 在 `styles/layout.css` 里取图表色板 token。
 */
export function ProfileAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      className={['profile-avatar', className].filter(Boolean).join(' ')}
      data-tone={avatarTone(name)}
      aria-hidden="true"
    >
      {avatarInitials(name)}
    </span>
  )
}
