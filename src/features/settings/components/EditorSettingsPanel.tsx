import { useMemo } from 'react'
import { useTheme } from '../../../context/useThemeContext'
import { useEditorSettings } from '../../../lib/editor/editorSettings'
import type { EditorThemeId } from '../../../lib/editor/editorThemeMeta'
import { listThemes } from '../../../components/editor/themeRegistry'
import { Select } from '../../../components/controls/Select'
import { Switch } from '../../../components/controls/Switch'
import { Badge } from '../../../components/controls/Badge'
import { StaticSqlPreview } from './StaticSqlPreview'

const SAMPLE_SQL = `SELECT
  channel,
  COUNT(*) AS uv
FROM sales.orders_daily
WHERE dt = CURRENT_DATE
GROUP BY channel
LIMIT 50;`

function PreviewPanel({
  mode,
  active,
  subtitle,
  themeId,
  fontSize,
}: {
  mode: 'light' | 'dark'
  active: boolean
  subtitle: string
  themeId: EditorThemeId
  fontSize: number
}) {
  return (
    <div className="ap-preview">
      <div className="ap-preview__head">
        <span className="ap-preview__title">
          {mode === 'dark' ? '深色预览' : '浅色预览'}
          <span className="ap-preview__sub">{subtitle}</span>
        </span>
        <Badge size="lg" shape="rect" tone="blue" className="ap-preview__badge">
          {active ? '当前生效' : mode === 'dark' ? '深色' : '浅色'}
        </Badge>
      </div>
      <div className="ap-preview__body">
        <StaticSqlPreview code={SAMPLE_SQL} themeId={themeId} fontSize={fontSize} />
      </div>
    </div>
  )
}

export function EditorSettingsPanel() {
  const { theme } = useTheme()
  const s = useEditorSettings()
  const rangePct = ((s.fontSize - 10) / (20 - 10)) * 100
  // 两档主题的下拉选项（模块级数据，只在挂载时算一次）
  const { lightThemeOptions, darkThemeOptions } = useMemo(() => {
    const all = listThemes()
    const toOptions = (ts: typeof all) => ts.map((t) => ({ value: t.id, label: t.label }))
    return {
      lightThemeOptions: toOptions(all.filter((t) => t.type === 'light')),
      darkThemeOptions: toOptions(all.filter((t) => t.type === 'dark')),
    }
  }, [])

  const labelOf = (id: string) => listThemes().find((t) => t.id === id)?.label ?? id

  return (
    <>
      {/* 代码预览 */}
      <section className="ap-section">
        <div className="ap-section-head">
          <span className="ap-section-title">代码预览</span>
          <p className="ap-section-desc">设置编辑器与代码预览的主题与排版。</p>
        </div>
        <div className="ap-rows">
          <div className="ap-row">
            <div className="ap-row__labels">
              <span className="ap-row__label">浅色代码主题</span>
              <span className="ap-row__desc">浅色模式下代码块使用的高亮主题。</span>
            </div>
            <Select
              className="ap-select"
              value={s.lightThemeId}
              options={lightThemeOptions}
              onChange={(v) => s.set('lightThemeId', v as EditorThemeId)}
              ariaLabel="浅色代码主题"
            />
          </div>

          <div className="ap-row">
            <div className="ap-row__labels">
              <span className="ap-row__label">深色代码主题</span>
              <span className="ap-row__desc">深色模式下代码块使用的高亮主题。</span>
            </div>
            <Select
              className="ap-select"
              value={s.darkThemeId}
              options={darkThemeOptions}
              onChange={(v) => s.set('darkThemeId', v as EditorThemeId)}
              ariaLabel="深色代码主题"
            />
          </div>

          <div className="ap-row">
            <div className="ap-row__labels">
              <span className="ap-row__label">长行自动换行</span>
              <span className="ap-row__desc">内容过长时在预览区域内自动换行。</span>
            </div>
            <Switch
              checked={s.wordWrap}
              label="长行自动换行"
              onChange={(next) => s.set('wordWrap', next)}
            />
          </div>

          <div className="ap-row">
            <div className="ap-row__labels">
              <span className="ap-row__label">显示小地图</span>
              <span className="ap-row__desc">在编辑器右侧显示代码缩略图。</span>
            </div>
            <Switch
              checked={s.showMinimap}
              label="显示小地图"
              onChange={(next) => s.set('showMinimap', next)}
            />
          </div>

          <div className="ap-row">
            <div className="ap-row__labels">
              <span className="ap-row__label">代码字号</span>
              <span className="ap-row__desc">调整代码预览的默认字号。</span>
            </div>
            <div className="ap-range-wrap">
              <input
                type="range"
                className="ap-range"
                min={10}
                max={20}
                step={1}
                value={s.fontSize}
                onChange={(e) => s.set('fontSize', Number(e.target.value))}
                aria-label="代码字号"
                style={{
                  background: `linear-gradient(to right, var(--accent-primary) 0 ${rangePct}%, var(--separator-default) ${rangePct}%)`,
                }}
              />
              <span className="ap-range-value">{s.fontSize}</span>
            </div>
          </div>
        </div>
      </section>

      {/* 实时预览（静态烘焙，与真实编辑器共用主题数据） */}
      <section className="ap-section">
        <div className="ap-section-head">
          <span className="ap-section-title">实时预览</span>
          <p className="ap-section-desc">右侧代码预览会按当前界面主题自动切换对应配色。</p>
        </div>
        <div className="ap-preview-grid">
          <PreviewPanel
            mode="light"
            active={theme === 'light'}
            subtitle={labelOf(s.lightThemeId)}
            themeId={s.lightThemeId}
            fontSize={s.fontSize}
          />
          <PreviewPanel
            mode="dark"
            active={theme === 'dark'}
            subtitle={labelOf(s.darkThemeId)}
            themeId={s.darkThemeId}
            fontSize={s.fontSize}
          />
        </div>
      </section>
    </>
  )
}
