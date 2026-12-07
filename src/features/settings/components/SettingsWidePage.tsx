import type { ReactNode } from 'react'
import { SETTINGS_STATS_CONTENT_WIDTH } from '../../../lib/settingsLayout'

/** 设置族里的宽内容列（账户与连接 / 用量）：宽度与顶栏 context 同一条来源。 */
export function SettingsWidePage({ children }: { children: ReactNode }) {
  return (
    <div
      className="settings-page stats-page"
      style={{
        maxWidth: SETTINGS_STATS_CONTENT_WIDTH,
        width: '100%',
        margin: '0 auto',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--sp-8)',
      }}
    >
      {children}
    </div>
  )
}
