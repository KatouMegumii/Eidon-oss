/**
 * 介绍站的语言切换。中文在构建时就写进了 HTML（`vite.site.config.ts` 把 `{{key}}` 换成
 * `copy/zh.json` 的值），所以不跑脚本也能读；这里只负责换成英文、再换回来，并记住选择。
 */
import './site.css'
import zh from './copy/zh.json'
import en from './copy/en.json'

type Lang = 'zh' | 'en'
type Copy = Record<string, string>

const COPY: Record<Lang, Copy> = { zh, en }
const STORAGE_KEY = 'eidon-site-lang'

function stored(): Lang {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'en' ? 'en' : 'zh'
  } catch {
    return 'zh'
  }
}

function apply(lang: Lang) {
  const copy = COPY[lang]
  const text = (key: string | undefined) =>
    key ? (copy[key] ?? zh[key as keyof typeof zh]) : undefined
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'
  for (const el of document.querySelectorAll<HTMLElement>('[data-i18n]')) {
    const value = text(el.dataset['i18n'])
    if (value !== undefined) el.textContent = value
  }
  for (const el of document.querySelectorAll<HTMLImageElement>('[data-i18n-alt]')) {
    const value = text(el.dataset['i18nAlt'])
    if (value !== undefined) el.alt = value
  }
  for (const el of document.querySelectorAll<HTMLElement>('[data-i18n-label]')) {
    const value = text(el.dataset['i18nLabel'])
    if (value !== undefined) el.setAttribute('aria-label', value)
  }
  for (const el of document.querySelectorAll<HTMLMetaElement>('[data-i18n-content]')) {
    const value = text(el.dataset['i18nContent'])
    if (value !== undefined) el.content = value
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-lang]')) {
    button.setAttribute('aria-pressed', String(button.dataset['lang'] === lang))
  }
}

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-lang]')) {
  button.addEventListener('click', () => {
    const lang: Lang = button.dataset['lang'] === 'en' ? 'en' : 'zh'
    try {
      localStorage.setItem(STORAGE_KEY, lang)
    } catch {
      // 隐私模式下写不进去：本次照样切换，只是不记住
    }
    apply(lang)
  })
}

if (stored() === 'en') apply('en')
