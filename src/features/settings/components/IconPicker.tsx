import { useState } from 'react'
import { ImagePlus, Sparkles } from 'lucide-react'
import { iconApi, ICON_TONES, type IconChoice, type IconView } from '../../../lib/iconApi'
import { BRAND_KEYS, BRAND_TITLE, type BrandKey } from '../../../components/icons/brandIcons'
import { BrandIcon, Initial } from '../../../components/icons/RowIcon'

/**
 * 编辑表单里的图标选择（S3）：自动 · 内置图标 · 首字母（六档颜色）· 选择图片。
 *
 * 一组切换按钮（选中的那格 `aria-pressed`，浅蓝底 + 蓝框）。「选择图片」由后端弹原生对话框并暂存，
 * 表单保存时才落成正式的（见 `lib/iconApi`）。`value` 为 `null` = 没动过（保存时不改图标）。
 */
export function IconPicker({
  current,
  name,
  autoBrand,
  value,
  onChange,
}: {
  /** 现在的图标（编辑时）；`null` = 自动 */
  current?: IconView | null
  name: string
  /** 「自动」会认成哪个内置图标（预览用）；认不出 = `null` */
  autoBrand: BrandKey | null
  /** 这次要改成什么；`null` = 不改 */
  value: IconChoice | null
  onChange: (choice: IconChoice, preview?: string) => void
}) {
  const [picking, setPicking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [imagePreview, setImagePreview] = useState<string | null>(
    current?.kind === 'image' ? current.data_url : null,
  )

  // 选中的是哪一格：这次改过就看改的，没改过就看现在的
  const selected: IconChoice =
    value ??
    (current == null
      ? { kind: 'auto' }
      : current.kind === 'image'
        ? { kind: 'image', staged: '' }
        : current)
  const isSelected = (c: IconChoice) =>
    selected.kind === c.kind &&
    (c.kind !== 'builtin' || (selected as { key: string }).key === c.key) &&
    (c.kind !== 'initial' || (selected as { tone: number }).tone === c.tone)

  const cell = (choice: IconChoice, label: string, content: React.ReactNode) => (
    <button
      key={`${choice.kind}-${'key' in choice ? choice.key : 'tone' in choice ? choice.tone : ''}`}
      type="button"
      aria-pressed={isSelected(choice)}
      aria-label={label}
      data-tooltip={label}
      className="icon-cell"
      onClick={() => onChange(choice)}
    >
      {content}
    </button>
  )

  const pickImage = async () => {
    setPicking(true)
    setError(null)
    try {
      const staged = await iconApi.pickImage()
      if (staged) {
        setImagePreview(staged.data_url)
        onChange({ kind: 'image', staged: staged.staged }, staged.data_url)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setPicking(false)
    }
  }

  return (
    <div className="icon-picker">
      <div className="icon-picker__grid" role="group" aria-label="图标">
        {cell(
          { kind: 'auto' },
          '自动',
          autoBrand ? <BrandIcon brand={autoBrand} /> : <Sparkles size={16} aria-hidden="true" />,
        )}
        {BRAND_KEYS.map((key) =>
          cell({ kind: 'builtin', key }, BRAND_TITLE[key], <BrandIcon brand={key} />),
        )}
        {Array.from({ length: ICON_TONES }, (_, i) => i + 1).map((tone) =>
          cell(
            { kind: 'initial', tone },
            `首字母 · 颜色 ${tone}`,
            <Initial text={name || '?'} tone={tone} />,
          ),
        )}
        <button
          type="button"
          aria-pressed={selected.kind === 'image'}
          aria-label="选择图片"
          data-tooltip="选择图片（PNG / JPEG / WebP，≤256 KB）"
          className="icon-cell"
          disabled={picking}
          onClick={() => void pickImage()}
        >
          {imagePreview ? (
            <img className="id-icon-img" src={imagePreview} alt="" />
          ) : (
            <ImagePlus size={16} aria-hidden="true" />
          )}
        </button>
      </div>
      {error && <p className="modal-form__error">{error}</p>}
    </div>
  )
}
