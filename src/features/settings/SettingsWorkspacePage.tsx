import { WorkspacePanel } from './components/WorkspacePanel'
import { SETTINGS_CONTENT_WIDTH } from '../../lib/settingsLayout'

/**
 * 设置 · 工作区（2026-11-17）。
 *
 * 从「外观」那页搬出来单独成页：工作区 / 自检 / 回收站讲的是"数据放在哪、怎么恢复"，
 * 与主题、快捷键那些外观偏好不是一类东西。顶栏 context 已经是「工作区」，
 * 所以页内不再重复一级标题（与「记忆」同一口径）。
 */
export default function SettingsWorkspacePage() {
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
      <WorkspacePanel />
    </div>
  )
}
