import { useState } from 'react'
import { Pencil, UserRoundCheck } from 'lucide-react'
import { IconButton } from '../../../components/controls/IconButton'
import { Input } from '../../../components/controls/Input'
import { ProfileAvatar } from '../../../components/ProfileAvatar'
import { useLocalProfile } from '../../../hooks/useLocalProfile'
import { listAccountLinks, type AccountLinkRegistration } from '../../../lib/connectorRegistry'

/**
 * 设置 → 账户 · 本机资料（OS-05，`docs/ENGINEERING.md` §7）。
 *
 * 一行：首字母头像 + 名字，右侧「改名」。名字缺省是系统用户名；改成空 = 回到它。
 * 装了身份插件时，关联着、给得出资料、且名字不同的那一条多一枚「用 X 资料填充」。
 */
export function LocalProfileCard() {
  const { profile, rename, renaming } = useLocalProfile()
  const [draft, setDraft] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const name = profile?.name ?? ''

  const commit = async (next: string) => {
    try {
      await rename(next)
      setDraft(null)
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }

  return (
    <section className="ap-section">
      <div className="ap-rows">
        <div className="ap-row">
          <div className="info-account">
            <ProfileAvatar name={name} className="info-account__avatar" />
            <div className="info-account__meta">
              {draft === null ? (
                <span className="info-account__name">{profile ? name : '—'}</span>
              ) : (
                <Input
                  aria-label="名字"
                  autoFocus
                  value={draft}
                  invalid={failed}
                  maxLength={40}
                  disabled={renaming}
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={() => void commit(draft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void commit(draft)
                    if (e.key === 'Escape') {
                      setDraft(null)
                      setFailed(false)
                    }
                  }}
                />
              )}
            </div>
          </div>
          <div className="ap-actions">
            {listAccountLinks().map((link) => (
              <FillFromLink
                key={link.id}
                link={link}
                current={name}
                disabled={!profile || renaming}
                onFill={(next) => void commit(next)}
              />
            ))}
            <IconButton
              label="改名"
              hideTitle
              data-tooltip="改名"
              disabled={!profile || draft !== null}
              onClick={() => setDraft(name)}
            >
              <Pencil size={16} aria-hidden="true" />
            </IconButton>
          </div>
        </div>
      </div>
    </section>
  )
}

/** 一条已关联账号的「用 X 资料填充」：只在它给得出、且与现名不同的名字时出现。 */
function FillFromLink({
  link,
  current,
  disabled,
  onFill,
}: {
  link: AccountLinkRegistration
  current: string
  disabled: boolean
  onFill: (name: string) => void
}) {
  const status = link.useStatus?.()
  const linkedName = status?.linked ? status.profile?.name?.trim() : undefined
  if (!linkedName || linkedName === current) return null
  const label = `用${link.label}资料填充`
  return (
    <IconButton
      label={label}
      hideTitle
      data-tooltip={label}
      disabled={disabled}
      onClick={() => onFill(linkedName)}
    >
      <UserRoundCheck size={16} aria-hidden="true" />
    </IconButton>
  )
}
