/**
 * Eidon 的 E 标记 —— **唯一出处**。
 *
 * 侧栏品牌位与「新建对话」的 hero 标题共用它：两处各画一份 SVG，
 * 迟早会走样（标志这种东西差一像素都像换了个产品）。
 * 颜色走 `currentColor`，底色/尺寸由外面的容器给。
 */
export function EidonMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="23 48 197 160" aria-hidden="true" focusable="false">
      <g fill="currentColor" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="38" cy="128" r="15" stroke="none" />
        <path d="M49 122 C70 114 69 62 96 62" fill="none" strokeWidth="14" />
        <path d="M52 128 H96" fill="none" strokeWidth="14" />
        <path d="M49 134 C70 142 69 194 96 194" fill="none" strokeWidth="14" />
        <rect x="91" y="48" width="129" height="28" rx="14" stroke="none" />
        <rect x="91" y="114" width="107" height="28" rx="14" stroke="none" />
        <rect x="91" y="180" width="129" height="28" rx="14" stroke="none" />
      </g>
    </svg>
  )
}
