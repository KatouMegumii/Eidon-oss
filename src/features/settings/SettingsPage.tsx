import { Moon, Monitor, Sun } from 'lucide-react'
import { useTheme, type ThemeMode } from '../../context/useThemeContext'
import { EditorSettingsPanel } from './components/EditorSettingsPanel'
import { StepDisplayPanel } from './components/StepDisplayPanel'
import { SETTINGS_CONTENT_WIDTH } from '../../lib/settingsLayout'

const THEME_OPTIONS: { mode: ThemeMode; label: string; desc: string; icon: typeof Sun }[] = [
  { mode: 'light', label: '浅色', desc: '始终使用浅色界面', icon: Sun },
  { mode: 'dark', label: '深色', desc: '始终使用深色界面', icon: Moon },
  { mode: 'system', label: '跟随系统', desc: '随系统外观自动切换', icon: Monitor },
]

export default function SettingsPage() {
  const { mode, setThemeMode } = useTheme()

  return (
    <>
      {/* Context title lives in the topbar (设置) — no duplicate h1 here
          (design doc §9). */}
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
        {/* 主题 */}
        <section className="ap-section">
          <div className="ap-section-head">
            <span className="ap-section-title">主题</span>
            <p className="ap-section-desc">
              选择应用的明暗外观，跟随系统会自动匹配当前系统的浅色/深色。
            </p>
          </div>
          <div className="ap-theme-grid">
            {THEME_OPTIONS.map((o) => {
              const active = mode === o.mode
              const Icon = o.icon
              return (
                <button
                  key={o.mode}
                  type="button"
                  className={`ap-theme-card${active ? ' ap-theme-card--active' : ''}`}
                  onClick={() => setThemeMode(o.mode)}
                >
                  <span className="ap-theme-card__icon">
                    <Icon size={16} />
                  </span>
                  <span className="ap-theme-card__text">
                    <span className="ap-theme-card__label">{o.label}</span>
                    <span className="ap-theme-card__desc">{o.desc}</span>
                  </span>
                  <span
                    className={`ap-theme-card__radio${active ? ' ap-theme-card__radio--active' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              )
            })}
          </div>
        </section>

        <StepDisplayPanel />

        <EditorSettingsPanel />
      </div>
    </>
  )
}
