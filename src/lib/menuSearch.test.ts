import { describe, it, expect } from 'vitest'
import { MENU_SEARCH_THRESHOLD, matchNameRank } from './menuSearch'

describe('matchNameRank（菜单搜索，照 DSH rankByName）', () => {
  it('空查询全部命中，保持原有顺序', () => {
    expect(matchNameRank('qwen3.7-max', '')).toBe(0)
    expect(matchNameRank('qwen3.7-max', '   ')).toBe(0)
  })

  it('大小写无关，支持不连续子序列', () => {
    expect(matchNameRank('qwen3.7-max', 'QWEN')).not.toBeNull()
    expect(matchNameRank('qwen3.7-max', 'q3')).not.toBeNull()
    expect(matchNameRank('DeepSeek-V4.1-Flash', 'dsv4')).not.toBeNull()
  })

  it('字符顺序不对或不存在就未命中', () => {
    expect(matchNameRank('qwen3.7-max', '3q')).toBeNull()
    expect(matchNameRank('qwen3.7-max', 'zzz')).toBeNull()
  })

  it('前缀命中排在非前缀命中之前', () => {
    const prefix = matchNameRank('qwen3.8-max', 'qwen')
    const infix = matchNameRank('deepseek-qwen-3', 'qwen')
    expect(prefix).not.toBeNull()
    expect(infix).not.toBeNull()
    expect(prefix as number).toBeLessThan(infix as number)
  })

  it('同为非前缀时，首个命中更靠前的排在前面', () => {
    const early = matchNameRank('zflash', 'flash')
    const late = matchNameRank('aaaflash', 'flash')
    expect(early as number).toBeLessThan(late as number)
  })
})

describe('MENU_SEARCH_THRESHOLD', () => {
  it('超过 4 项才搜（DSH 的 choices.length > 4），模型与项目共用一个阈值', () => {
    expect(MENU_SEARCH_THRESHOLD).toBe(4)
  })
})
