import { KeyboardShortcutPanel } from './components/KeyboardShortcutPanel'
import { SETTINGS_SHORTCUTS_CONTENT_WIDTH } from '../../lib/settingsLayout'
import type { ShortcutScope } from '../../lib/shortcuts/registry'

/**
 * 设置 · 快捷键 · 一个**作用域**一页（软件本体 / SQL 编辑器 / 页面编辑器）。
 * 侧栏那一组的三个子项分别指向这里（用户 2026-10-10："独立一个大项……下面有子项"）。
 */
export default function SettingsShortcutsPage({ scope }: { scope: ShortcutScope }) {
  return (
    <div
      className="settings-page"
      style={{ maxWidth: SETTINGS_SHORTCUTS_CONTENT_WIDTH, width: '100%', margin: '0 auto' }}
    >
      <KeyboardShortcutPanel scope={scope} />
    </div>
  )
}
