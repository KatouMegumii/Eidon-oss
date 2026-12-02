// 查找悬浮窗（Monaco 内置 find widget）最小宽度对齐：把 FIND_WIDGET_INITIAL_WIDTH 从 419 改为 309。
// Monaco 用该常量同时控制「初始宽度」与「拖动缩窄的下限」，改它才能既缩窄又保持可拖动。
// patch-package 不识别 pnpm-lock.yaml，故用这个幂等 postinstall 脚本直接改 node_modules。
//
// 用法：pnpm install 后自动运行（package.json 的 postinstall），也可手动 `node scripts/patch-monaco-find-width.js`。
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const root = process.cwd()
const MONACO_DIR = join(root, 'node_modules', 'monaco-editor')
const OLD = 'FIND_WIDGET_INITIAL_WIDTH = 419'
const NEW = 'FIND_WIDGET_INITIAL_WIDTH = 309'

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (name === 'findWidget.js') out.push(p)
  }
  return out
}

if (!existsSync(MONACO_DIR)) {
  console.warn('[patch-monaco-find-width] monaco-editor not found, skip')
  process.exit(0)
}

let patched = 0
for (const file of walk(MONACO_DIR)) {
  let src = readFileSync(file, 'utf8')
  if (src.includes(OLD)) {
    src = src.replace(OLD, NEW)
    writeFileSync(file, src)
    patched++
    console.log(`[patch-monaco-find-width] ${file}`)
  }
}

// 清掉 Vite 预打包缓存里的 monaco-editor，让 dev server 重启时用上改后的 find widget。
const viteDeps = join(root, 'node_modules', '.vite', 'deps')
if (existsSync(viteDeps)) {
  for (const f of readdirSync(viteDeps)) {
    if (f.startsWith('monaco-editor')) {
      rmSync(join(viteDeps, f), { force: true })
      console.log(`[patch-monaco-find-width] cleared ${f}`)
    }
  }
}

console.log(patched ? `[patch-monaco-find-width] patched ${patched} file(s) (419 → 309)` : '[patch-monaco-find-width] already patched / no match')
