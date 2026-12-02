import { MemoryPanel } from './components/MemoryPanel'
import { SETTINGS_CONTENT_WIDTH } from '../../lib/settingsLayout'

/**
 * 设置 · 记忆（2026-11-16）。
 *
 * 记忆由助手在对话里写（`remember` / 轮末蒸馏），这一页只管"看得见、能改、能删"：
 * 设置（自动记忆开关）与记忆本身分成两块，记忆一条一条可展开、可就地编辑（2026-11-16 改版）。
 */
export default function SettingsMemoryPage() {
  return (
    <div
      className="settings-page"
      style={{
        maxWidth: SETTINGS_CONTENT_WIDTH,
        width: '100%',
        margin: '0 auto',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--sp-6)',
      }}
    >
      <MemoryPanel />
    </div>
  )
}
