import { defineConfig, type Plugin } from 'vite'
import { readFileSync } from 'fs'
import { resolve } from 'path'

/**
 * 项目介绍站（GitHub Pages）：`site/` 是一个独立的 Vite 入口，与应用构建互不相干。
 *
 * - 构建到 `site/dist`，`base` 是仓库名（Pages 的地址是 `<user>.github.io/Eidon-oss/`）；
 * - 不用 React：一页静态内容加一个语言开关，纯 HTML / CSS / 几十行 TS 就够；
 * - 样式直接引应用的 `src/styles/tokens.css`，截图直接引 `docs/screenshots/`（与 README 同一份）。
 *
 * 文案在 `site/copy/{zh,en}.json`。HTML 里写 `{{key}}`，构建时换成中文，所以不跑脚本也能读；
 * 英文由 `site/main.ts` 运行时换上。两份文案的键对不上、或 HTML 用了不存在的键，构建直接失败。
 */
const SITE = resolve(__dirname, 'site')

const readCopy = (lang: string): Record<string, string> =>
  JSON.parse(readFileSync(resolve(SITE, 'copy', `${lang}.json`), 'utf8')) as Record<string, string>

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function siteCopy(): Plugin {
  return {
    name: 'eidon-site-copy',
    // 开发时：HTML 里的 `../docs/screenshots/*.png` 会落到 base 之外，这里直接把文件给出去。
    // 构建不走这里（构建时 Vite 自己把图片收进 assets）。
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const match = req.url?.match(/^\/docs\/screenshots\/([\w-]+\.png)$/)
        if (!match) return next()
        res.setHeader('Content-Type', 'image/png')
        res.end(readFileSync(resolve(__dirname, 'docs/screenshots', match[1]!)))
      })
    },
    transformIndexHtml(html) {
      const zh = readCopy('zh')
      const en = readCopy('en')
      const onlyZh = Object.keys(zh).filter((key) => !(key in en))
      const onlyEn = Object.keys(en).filter((key) => !(key in zh))
      if (onlyZh.length || onlyEn.length) {
        throw new Error(
          `site/copy 两份文案的键对不上：只在 zh 里 [${onlyZh.join(', ')}]，只在 en 里 [${onlyEn.join(', ')}]`,
        )
      }
      return html.replace(/\{\{([\w.]+)\}\}/g, (_, key: string) => {
        const value = zh[key]
        if (value === undefined) throw new Error(`site/index.html 用了不存在的文案键：${key}`)
        return escapeHtml(value)
      })
    },
  }
}

export default defineConfig({
  root: SITE,
  base: '/Eidon-oss/',
  plugins: [siteCopy()],
  // 截图与 tokens 在 `site/` 外面
  server: { port: 4180, fs: { allow: [__dirname] } },
  preview: { port: 4180 },
  build: {
    outDir: resolve(SITE, 'dist'),
    emptyOutDir: true,
    // 截图都是 2x 的 PNG：留成文件，不内联成 base64
    assetsInlineLimit: 0,
  },
})
