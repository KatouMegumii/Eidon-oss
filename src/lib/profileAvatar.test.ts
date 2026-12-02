import { describe, expect, it } from 'vitest'
import { AVATAR_TONES, avatarInitials, avatarTone } from './profileAvatar'

describe('首字母头像', () => {
  it('拉丁名取两个词的首字母，其余取第一个字', () => {
    expect(avatarInitials('Ada Lovelace')).toBe('AL')
    expect(avatarInitials('ada')).toBe('A')
    expect(avatarInitials('小林')).toBe('小')
    expect(avatarInitials('  ')).toBe('?')
  })

  it('配色按名字稳定，落在色板档位里', () => {
    expect(avatarTone('小林')).toBe(avatarTone(' 小林 '))
    for (const name of ['a', 'Ada', '小林', 'yi.d']) {
      const tone = avatarTone(name)
      expect(tone).toBeGreaterThanOrEqual(1)
      expect(tone).toBeLessThanOrEqual(AVATAR_TONES)
    }
  })
})
