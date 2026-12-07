import { useState } from 'react'
import { Input } from '../../../components/controls/Input'
import { ProfileAvatar } from '../../../components/ProfileAvatar'
import { useLocalProfile } from '../../../hooks/useLocalProfile'
import {
  listAccountLinks,
  type AccountLinkRegistration,
  type RowAction,
} from '../../../lib/connectorRegistry'
import { IdentityList, IdentityRow } from './IdentityRow'
import { useSingleExpand } from './useSingleExpand'
import { SecretStorageRow } from './SecretStorageRow'
import { SettingsSection } from './SettingsSection'

/**
 * 设置 → 账户（S1）：一张卡。第一行是本机资料（内核，`docs/ENGINEERING.md` §7），
 * 下面每条已关联账号一行（插件注册）。「填充资料」挂在给得出名字的那条关联上。
 */
export function AccountSection() {
  const local = useLocalProfile()
  const expand = useSingleExpand()
  const links = listAccountLinks()

  return (
    <SettingsSection title="账户">
      <IdentityList label="账户">
        <LocalProfileRow local={local} />
        {links.map((link) => (
          <AccountLinkRow
            key={link.id}
            link={link}
            currentName={local.profile?.name ?? ''}
            fillDisabled={!local.profile || local.renaming}
            onFill={(name) => void local.rename(name).catch(() => undefined)}
            expanded={expand.isOpen(link.id)}
            onToggle={() => expand.toggle(link.id)}
          />
        ))}
      </IdentityList>
      <SecretStorageRow />
    </SettingsSection>
  )
}

/** 本机资料：首字母头像 + 名字，主要动作「改名」。名字缺省是系统用户名；改成空 = 回到它。 */
function LocalProfileRow({ local }: { local: ReturnType<typeof useLocalProfile> }) {
  const { profile, rename, renaming } = local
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
    <IdentityRow
      view={{
        icon: <ProfileAvatar name={name} className="id-row__avatar" />,
        name: profile ? name : '—',
        primary: {
          id: 'rename',
          label: '改名',
          disabled: !profile || draft !== null,
          onSelect: () => setDraft(name),
        },
      }}
      editor={
        draft === null ? undefined : (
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
        )
      }
    />
  )
}

/**
 * 一条已关联账号：行由插件给；关联着、给得出名字、且与本机资料不同时，
 * 内核在它上面挂「填充资料」（当主要动作，插件自己的主要动作挪进 `⋯`）。
 */
function AccountLinkRow({
  link,
  currentName,
  fillDisabled,
  onFill,
  expanded,
  onToggle,
}: {
  link: AccountLinkRegistration
  currentName: string
  fillDisabled: boolean
  onFill: (name: string) => void
  expanded: boolean
  onToggle: () => void
}) {
  const status = link.useStatus?.()
  const linkedName = status?.linked ? status.profile?.name?.trim() : undefined
  const fill: RowAction | null =
    linkedName && linkedName !== currentName
      ? {
          id: 'fill-profile',
          label: '填充资料',
          disabled: fillDisabled,
          onSelect: () => onFill(linkedName),
        }
      : null
  const { Row } = link

  return (
    <Row>
      {(view) => (
        <IdentityRow
          view={
            fill
              ? {
                  ...view,
                  primary: fill,
                  actions: [...(view.primary ? [view.primary] : []), ...(view.actions ?? [])],
                }
              : view
          }
          expanded={expanded}
          onToggle={onToggle}
        />
      )}
    </Row>
  )
}
