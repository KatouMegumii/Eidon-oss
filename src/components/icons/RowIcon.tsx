import { Globe } from 'lucide-react'
import type { IconView } from '../../lib/iconApi'
import { BRAND_PATH, BRAND_TITLE, type BrandKey } from './brandIcons'

/**
 * 一行的图标（S3）：用户选过就用选的（内置图标 / 首字母 + 颜色档 / 图片），没选过按 `auto` 认。
 * 认不出的时候 `fallback` 兜底（端点给协议图标，其余给首字母）。
 */
export function RowIcon({
  icon,
  auto,
  name,
  fallback,
}: {
  icon?: IconView | null
  /** 没选过时按类型 / 地址认出的内置图标 */
  auto?: BrandKey | null
  /** 首字母用 */
  name: string
  fallback?: React.ReactNode
}) {
  if (icon?.kind === 'image') return <img className="id-icon-img" src={icon.data_url} alt="" />
  if (icon?.kind === 'initial') return <Initial text={name} tone={icon.tone} />
  if (icon?.kind === 'builtin') return <BrandIcon brand={icon.key as BrandKey} />
  if (auto) return <BrandIcon brand={auto} />
  return <>{fallback ?? <Initial text={name} tone={0} />}</>
}

/** 内置品牌图标：单色，跟着 `currentColor`。 */
export function BrandIcon({ brand, size = 16 }: { brand: BrandKey; size?: number }) {
  if (brand === 'http') return <Globe size={size} aria-hidden="true" />
  const d = BRAND_PATH[brand]
  if (!d) return null
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      role="img"
      aria-label={BRAND_TITLE[brand]}
    >
      <path d={d} />
    </svg>
  )
}

/** 首字母 + 颜色档（0 = 中性灰，1–6 = 六档颜色）。 */
export function Initial({ text, tone }: { text: string; tone: number }) {
  return (
    <span className={`id-mark id-mark--tone-${tone}`}>{(text.trim()[0] ?? '?').toUpperCase()}</span>
  )
}
