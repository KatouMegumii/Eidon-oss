/**
 * 首字母头像（OS-05）：按名字画，不存图片。
 *
 * - 字：拉丁名取前两个词的首字母（`Ada Lovelace` → `AL`），只有一个词取首字母；
 *   其余（中文等）取第一个字。都转大写。
 * - 色：名字的稳定散列落到 6 档之一（`data-tone`），色值在样式表里、走图表色板 token。
 */
export const AVATAR_TONES = 6

export function avatarInitials(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '?'
  const words = trimmed.split(/\s+/)
  const latin = /^[A-Za-z]/
  if (words.length > 1 && latin.test(words[0]!) && latin.test(words[1]!)) {
    return (words[0]!.charAt(0) + words[1]!.charAt(0)).toUpperCase()
  }
  return Array.from(trimmed)[0]!.toUpperCase()
}

export function avatarTone(name: string): number {
  let h = 0
  for (const ch of name.trim()) h = (h * 31 + ch.codePointAt(0)!) >>> 0
  return (h % AVATAR_TONES) + 1
}
