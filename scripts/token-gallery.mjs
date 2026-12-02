// 生成设计 token 的可视化对照页（缺省写到 test-results/token-gallery.html，已被 git 忽略）。
//
// 为什么是生成器而不是手写页面：
//   1) 页面直接 link 真实的 src/styles/tokens.css，色块/字号/间距全部用 var(--token) 渲染，
//      改 token 页面自动跟着变 —— 不做第二份真相；
//   2) 每个 token 旁边标"用了几处"，能一眼看出哪些是活的、哪些是预留；
//   3) 增删 token 后跑一次 `node scripts/token-gallery.mjs` 即可，不用手工维护列表。
//
// 用法：node scripts/token-gallery.mjs [--out <路径>]
import { mkdirSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outArg = process.argv.indexOf('--out')
const OUT = outArg > 0 ? resolve(process.argv[outArg + 1]) : join(ROOT, 'test-results/token-gallery.html')

// ── 1. 解析 tokens.css ────────────────────────────────────────────────
const css = readFileSync(join(ROOT, 'src/styles/tokens.css'), 'utf8')
const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '')

function blockOf(selector) {
  const at = stripped.indexOf(selector)
  if (at < 0) return {}
  const open = stripped.indexOf('{', at)
  const close = stripped.indexOf('\n}', open)
  const body = stripped.slice(open + 1, close)
  const out = {}
  for (const m of body.matchAll(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/gm)) out[m[1]] = m[2].trim()
  return out
}
const dark = { ...blockOf(':root,\n[data-theme=\'dark\']'), ...blockOf(":root,\n[data-theme='dark']") }
const light = blockOf("[data-theme='light']")
const root = {}
for (const m of stripped.slice(0, stripped.indexOf(":root,\n[data-theme")).matchAll(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/gm)) {
  root[m[1]] = m[2].trim()
}

// ── 2. 统计使用次数（真实代码里 var(--x) 出现几次）────────────────────
function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) walk(p, acc)
    else if (/\.(css|ts|tsx)$/.test(name) && !name.endsWith('.test.ts') && !name.endsWith('.test.tsx')) acc.push(p)
  }
  return acc
}
const usage = new Map()
for (const file of walk(join(ROOT, 'src'))) {
  const isTokens = file.endsWith('styles/tokens.css')
  let src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  if (isTokens) {
    // tokens.css 里的基础规则（body / input / scrollbar / shimmer）确实在用 token，
    // 但 `--a: var(--b)` 这种定义行不算使用 —— 去掉定义行再统计。
    src = src
      .split('\n')
      .filter((line) => !/^\s*--[a-z0-9-]+\s*:/.test(line))
      .join('\n')
  }
  for (const m of src.matchAll(/var\((--[a-z0-9-]+)/g)) usage.set(m[1], (usage.get(m[1]) || 0) + 1)
}

// ── 3. 归类 ──────────────────────────────────────────────────────────
const COLOR_RE = /^(#|rgb|hsl|color-mix|linear-gradient)/i
const isColor = (v) => COLOR_RE.test(v) || /^var\(--(accent|status|bg|text|separator|chart|brand|warning|error|sidebar|toggle|scrollbar|turn|bubble|menu|code|table|input|focus|page-grid)/.test(v)

const all = new Map()
for (const [name, value] of Object.entries(root)) all.set(name, { name, dark: value, light: light[name] || value })
for (const [name, value] of Object.entries(dark)) if (!all.has(name)) all.set(name, { name, dark: value, light: light[name] || value })

const groups = [
  { id: 'type', title: '排版 Type', note: '字号 7 档、行高与字号配对、字重、字体栈', match: (n, v) => /^--(text-[a-z]+|lh-|font-weight-|line-height-)/.test(n) && !isColor(v) },
  { id: 'font', title: '字体栈 Font family', note: 'sans = UI；mono = 代码；brand = 字标专用', match: (n) => /^--font-(sans|mono|brand)$/.test(n) },
  { id: 'bg', title: '背景与表面 Surfaces', note: 'Level 0 窗口 / Level 1 面板 / Level 2 浮层', match: (n) => /^--bg-/.test(n) },
  { id: 'text', title: '文字 Text', note: '透明度梯子：primary → disabled', match: (n, v) => /^--text-/.test(n) && isColor(v) },
  { id: 'line', title: '分隔线与焦点 Separators', note: '卡片/表格用 subtle，控件边框用 default/strong', match: (n) => /^--(separator-|focus-ring|page-grid-|table-border-)/.test(n) },
  { id: 'accent', title: '强调色 Accent', note: '全站只有一个强调色，浅底 + 蓝字', match: (n) => /^--accent-/.test(n) },
  { id: 'status', title: '状态 Status', note: '成功 / 警告 / 错误 / 信息；*-soft 是浅底', match: (n) => /^--(status-|warning-soft|error-soft)/.test(n) },
  { id: 'comp', title: '组件专用 Component', note: '侧栏选中、开关、滚动条、AI 轮次、气泡、菜单材质', match: (n) => /^--(sidebar-|toggle-|scrollbar-|turn-|bubble-|menu-|code-block-|button-elevated-|shimmer-)/.test(n) },
  { id: 'input', title: '输入框 Input', note: '全局 input 的底色与边线（明暗不同）', match: (n) => /^--input-/.test(n) },
  { id: 'chart', title: '图表 Chart', note: 'P5 停用后仅 1/2 在用，3–8 为预留', match: (n) => /^--chart-/.test(n) },
  { id: 'brand', title: '品牌 Brand', note: '不随主题变；只允许品牌组件引用', match: (n) => /^--brand-/.test(n) },
  { id: 'space', title: '间距 Spacing', note: '4px 网格；跨度条就是实际宽度', match: (n) => /^--sp-/.test(n) },
  { id: 'radius', title: '圆角 Radius', note: '高度决定圆角：≤30 → sm，32–56 → md，面板 → lg/2xl', match: (n) => /^--r-/.test(n) },
  { id: 'shadow', title: '阴影 Shadow', note: '只给 Level 2 浮层用', match: (n) => /^--shadow-/.test(n) },
  { id: 'motion', title: '动效 Motion', note: 'hover 120ms / 浮层 200ms', match: (n) => /^--t-/.test(n) },
  { id: 'size', title: '控件与图标尺寸', note: '控件高度 4 档、图标 3 档', match: (n) => /^--(control-h-|icon-)/.test(n) },
  { id: 'z', title: '层级 z-index', note: '唯一一张表：9 层，新加浮层先在这里挑，不许再写裸数字', match: (n) => /^--z-/.test(n) },
  { id: 'layout', title: '布局常量', note: '外壳与共用浮层的几何', match: (n) => /^--(overlay-panel-|global-topbar-height)/.test(n) },
]
const assigned = new Set()
for (const g of groups) {
  g.items = [...all.values()].filter((t) => !assigned.has(t.name) && g.match(t.name, t.dark))
  for (const t of g.items) assigned.add(t.name)
}
const leftover = [...all.values()].filter((t) => !assigned.has(t.name))
if (leftover.length) groups.push({ id: 'other', title: '未归类', note: '', items: leftover })

// ── 4. 渲染 ──────────────────────────────────────────────────────────
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const n = (name) => usage.get(name) || 0
const badge = (name) => {
  const c = n(name)
  if (!c) return '<span class="tg-badge tg-badge--unused">未采用</span>'
  return `<span class="tg-badge">${c} 处</span>`
}
const head = (t) => `<div class="tg-card-head"><code>${esc(t.name)}</code>${badge(t.name)}</div>`
const vals = (t) =>
  t.dark === t.light
    ? `<div class="tg-val">${esc(t.dark)}</div>`
    : `<div class="tg-val"><b>暗</b> ${esc(t.dark)}<br><b>亮</b> ${esc(t.light)}</div>`

const cardColor = (t) => {
  if (/blur\(|saturate\(/.test(t.dark)) {
    return `<div class="tg-card" data-name="${esc(t.name)}">
      ${head(t)}
      <div class="tg-swatch tg-swatch--filter" style="backdrop-filter:var(${t.name})">菜单材质</div>
      ${vals(t)}
    </div>`
  }
  const prop = /gradient\(/.test(t.dark) ? 'background' : 'background-color'
  // 名字以 -border 结尾的是描边色，画成框比画成填充更准确
  if (/-border$/.test(t.name)) {
    return `<div class="tg-card" data-name="${esc(t.name)}">
      ${head(t)}
      <div class="tg-swatch"><div class="tg-swatch-frame" style="border-color:var(${t.name})"></div></div>
      ${vals(t)}
    </div>`
  }
  return `<div class="tg-card" data-name="${esc(t.name)}">
    ${head(t)}
    <div class="tg-swatch"><div class="tg-swatch-fill" style="${prop}:var(${t.name})"></div></div>
    ${vals(t)}
  </div>`
}

const cardLineColor = (t) => `<div class="tg-card" data-name="${esc(t.name)}">
  ${head(t)}
  <div class="tg-linebox"><div class="tg-line" style="background:var(${t.name})"></div></div>
  ${vals(t)}
</div>`

const cardRing = (t) => `<div class="tg-card" data-name="${esc(t.name)}">
  ${head(t)}
  <div class="tg-linebox"><div class="tg-ring" style="box-shadow:0 0 0 3px var(${t.name})"></div></div>
  ${vals(t)}
</div>`

const cardColorText = (t) => `<div class="tg-card" data-name="${esc(t.name)}">
  ${head(t)}
  <div class="tg-swatch tg-swatch--text" style="color:var(${t.name})">见微 Eidon · The quick brown fox</div>
  ${vals(t)}
</div>`

const LH = { '--text-caption': '--lh-caption', '--text-callout': '--lh-callout', '--text-control': '--lh-control', '--text-body': '--lh-body', '--text-card': '--lh-card', '--text-section': '--lh-section', '--text-title': '--lh-title' }
const cardType = (t) => {
  const lh = LH[t.name]
  const style = `font-size:var(${t.name})` + (lh ? `;line-height:var(${lh})` : '')
  return `<div class="tg-card tg-card--wide" data-name="${esc(t.name)}">
    ${head(t)}
    <div class="tg-specimen" style="${style}">见微 Eidon — 数据工作台 0123</div>
    <div class="tg-val">${esc(t.dark)}${lh ? ` / 行高 var(${lh})` : ''}</div>
  </div>`
}
const cardLine = (t) => `<div class="tg-card" data-name="${esc(t.name)}">
  ${head(t)}
  <div class="tg-specimen" style="line-height:var(${t.name})">两行文字<br>看行高</div>
  <div class="tg-val">${esc(t.dark)}</div>
</div>`
const cardWeight = (t) => `<div class="tg-card" data-name="${esc(t.name)}">
  ${head(t)}
  <div class="tg-specimen" style="font-weight:var(${t.name});font-size:20px">Eidon 见微 600</div>
  <div class="tg-val">${esc(t.dark)}</div>
</div>`
const cardFont = (t) => `<div class="tg-card tg-card--wide" data-name="${esc(t.name)}">
  ${head(t)}
  <div class="tg-specimen" style="font-family:var(${t.name});font-size:20px">Eidon 见微 · 0123 Il1</div>
  <div class="tg-val tg-val--mono">${esc(t.dark)}</div>
</div>`
const cardSpace = (t) => `<div class="tg-card" data-name="${esc(t.name)}">
  ${head(t)}
  <div class="tg-bar-wrap"><div class="tg-bar" style="width:var(${t.name})"></div></div>
  <div class="tg-val">${esc(t.dark)}</div>
</div>`
const cardRadius = (t) => `<div class="tg-card" data-name="${esc(t.name)}">
  ${head(t)}
  <div class="tg-box" style="border-radius:var(${t.name})"></div>
  <div class="tg-val">${esc(t.dark)}</div>
</div>`
const cardShadow = (t) => `<div class="tg-card" data-name="${esc(t.name)}">
  ${head(t)}
  <div class="tg-shadow-stage"><div class="tg-box tg-box--shadow" style="box-shadow:var(${t.name})"></div></div>
  <div class="tg-val">${esc(t.dark)}</div>
</div>`
const cardMotion = (t) => `<div class="tg-card" data-name="${esc(t.name)}">
  ${head(t)}
  <div class="tg-btn">悬停看过渡</div>
  <div class="tg-val">${esc(t.dark)}</div>
</div>`
const cardHeight = (t) => `<div class="tg-card" data-name="${esc(t.name)}">
  ${head(t)}
  <div class="tg-box tg-box--h" style="height:var(${t.name})"></div>
  <div class="tg-val">${esc(t.dark)}</div>
</div>`
const cardIcon = (t) => `<div class="tg-card" data-name="${esc(t.name)}">
  ${head(t)}
  <div class="tg-box tg-box--icon" style="width:var(${t.name});height:var(${t.name})"></div>
  <div class="tg-val">${esc(t.dark)}</div>
</div>`
const cardZ = (t) => `<div class="tg-card" data-name="${esc(t.name)}">
  ${head(t)}
  <div class="tg-z" style="width:min(calc(var(${t.name}) / 10 * 1px + 12px), 100%)"></div>
  <div class="tg-val">${esc(t.dark)}</div>
</div>`

const render = (t, groupId) => {
  if (groupId === 'type') {
    if (/^--text-/.test(t.name)) return cardType(t)
    if (/^--lh-/.test(t.name)) return cardLine(t)
    if (/^--font-weight-/.test(t.name)) return cardWeight(t)
    return cardLine(t)
  }
  if (groupId === 'font') return cardFont(t)
  if (groupId === 'space') return cardSpace(t)
  if (groupId === 'radius') return cardRadius(t)
  if (groupId === 'shadow') return cardShadow(t)
  if (groupId === 'motion') return cardMotion(t)
  if (groupId === 'size') return /^--control-h-/.test(t.name) ? cardHeight(t) : cardIcon(t)
  if (groupId === 'z') return cardZ(t)
  if (groupId === 'text') return cardColorText(t)
  if (groupId === 'line') {
    if (/^--focus-ring$/.test(t.name)) return cardRing(t)
    return cardLineColor(t)
  }
  if (['bg', 'accent', 'status', 'comp', 'input', 'chart', 'brand'].includes(groupId)) return cardColor(t)
  return cardColor(t)
}

const total = all.size
const used = [...all.keys()].filter((k) => n(k) > 0).length

const sections = groups
  .filter((g) => g.items.length)
  .map(
    (g) => `<section class="tg-section" id="${g.id}">
  <h2>${g.title}<span class="tg-count">${g.items.length}</span></h2>
  ${g.note ? `<p class="tg-note">${g.note}</p>` : ''}
  <div class="tg-grid tg-grid--${g.id}">${g.items.map((t) => render(t, g.id)).join('\n')}</div>
</section>`
  )
  .join('\n')

const nav = groups
  .filter((g) => g.items.length)
  .map((g) => `<a href="#${g.id}">${g.title.split(' ')[0]}<b>${g.items.length}</b></a>`)
  .join('')

const html = `<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Eidon 设计 Token 对照表</title>
<link rel="stylesheet" href="../../src/styles/tokens.css">
<style>
  /* 页面自身样式：全部走 token，不引入新的颜色值 */
  body.tg { overflow: auto; background: var(--bg-window); color: var(--text-primary); }
  .tg-top { position: sticky; top: 0; z-index: 10; background: var(--bg-toolbar); backdrop-filter: blur(20px);
    border-bottom: 1px solid var(--separator-subtle); padding: 14px 24px 10px; }
  .tg-head { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
  .tg-head h1 { font-size: var(--text-section); font-weight: var(--font-weight-semibold); letter-spacing: -0.01em; }
  .tg-head .tg-meta { font-size: var(--text-caption); color: var(--text-tertiary); }
  .tg-tools { margin-left: auto; display: flex; gap: 8px; align-items: center; }
  .tg-search { width: 200px; height: var(--control-h-md); padding: 0 10px; font-size: var(--text-control);
    background: var(--input-bg); border: 1px solid var(--input-border); border-radius: var(--r-sm); }
  .tg-toggle { height: var(--control-h-md); padding: 0 12px; font-size: var(--text-control); color: var(--text-secondary);
    background: var(--bg-neutral-fill); border-radius: var(--r-sm); }
  .tg-toggle:hover { background: var(--accent-soft); color: var(--accent-primary); }
  .tg-nav { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 10px; }
  .tg-nav a { display: inline-flex; gap: 6px; align-items: center; font-size: var(--text-caption); color: var(--text-secondary);
    padding: 3px 8px; border-radius: var(--r-full); background: var(--bg-surface-secondary); text-decoration: none; }
  .tg-nav a:hover { background: var(--accent-soft); color: var(--accent-primary); }
  .tg-nav b { font-weight: var(--font-weight-medium); color: var(--text-tertiary); }
  .tg-main { max-width: 1240px; margin: 0 auto; padding: 20px 24px 80px; }
  .tg-section { margin-top: 34px; }
  .tg-section h2 { font-size: var(--text-card); font-weight: var(--font-weight-semibold); display: flex; align-items: center; gap: 8px;
    padding-bottom: 8px; border-bottom: 1px solid var(--separator-subtle); }
  .tg-count { font-size: var(--text-caption); font-weight: var(--font-weight-normal); color: var(--text-tertiary); }
  .tg-note { margin-top: 8px; font-size: var(--text-caption); color: var(--text-tertiary); }
  .tg-grid { display: grid; gap: 10px; margin-top: 14px; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); }
  .tg-card { border: 1px solid var(--separator-subtle); border-radius: var(--r-lg); padding: 10px; background: var(--bg-surface);
    display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .tg-card--wide { grid-column: span 2; }
  .tg-card-head { display: flex; align-items: center; gap: 6px; justify-content: space-between; }
  .tg-card-head code { font-family: var(--font-mono); font-size: var(--text-caption); color: var(--text-primary);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tg-badge { flex: none; font-size: 10px; padding: 1px 6px; border-radius: var(--r-full);
    background: var(--accent-soft); color: var(--accent-primary); }
  .tg-badge--unused { background: var(--warning-soft); color: var(--status-warning); }
  .tg-swatch { position: relative; height: 54px; border-radius: var(--r-sm); border: 1px solid var(--separator-subtle);
    overflow: hidden;
    background-image:
      linear-gradient(45deg, var(--separator-subtle) 25%, transparent 25%, transparent 75%, var(--separator-subtle) 75%),
      linear-gradient(45deg, var(--separator-subtle) 25%, transparent 25%, transparent 75%, var(--separator-subtle) 75%);
    background-size: 10px 10px; background-position: 0 0, 5px 5px; background-color: var(--bg-surface); }
  .tg-swatch-fill { position: absolute; inset: 0; }
  .tg-swatch-frame { position: absolute; inset: 10px; border: 3px solid transparent; border-radius: var(--r-sm); }
  .tg-swatch--filter { display: flex; align-items: center; justify-content: center; font-size: var(--text-caption);
    color: var(--text-secondary); background: var(--bg-menu); border-radius: var(--r-sm); }
  .tg-linebox { height: 54px; display: flex; align-items: center; padding: 0 6px; }
  .tg-line { height: 2px; width: 100%; border-radius: var(--r-full); }
  .tg-ring { width: 22px; height: 22px; margin: auto; border-radius: var(--r-full); background: var(--bg-surface); }
  .tg-swatch--text { height: auto; border: 0; padding: 8px 2px; font-size: var(--text-body); }
  .tg-val { font-family: var(--font-mono); font-size: 10px; line-height: 1.5; color: var(--text-tertiary); word-break: break-all; }
  .tg-val b { color: var(--text-secondary); font-weight: var(--font-weight-medium); }
  .tg-specimen { color: var(--text-primary); }
  .tg-bar-wrap { height: 24px; display: flex; align-items: center; }
  .tg-bar { height: 10px; border-radius: var(--r-xs); background: var(--accent-primary); min-width: 2px; }
  .tg-box { width: 54px; height: 54px; background: var(--bg-surface-secondary); border: 1px solid var(--separator-default); }
  .tg-shadow-stage { height: 76px; display: flex; align-items: center; justify-content: center;
    background: var(--bg-surface-secondary); border-radius: var(--r-sm); }
  .tg-box--shadow { border: 0; background: var(--bg-surface); width: 46px; height: 46px; border-radius: var(--r-sm); }
  .tg-box--h { width: 100%; background: var(--accent-soft); border-color: var(--accent-primary); }
  .tg-box--icon { background: var(--accent-soft); border-color: var(--accent-primary); border-radius: var(--r-xs); }
  .tg-btn { height: var(--control-h-md); display: inline-flex; align-items: center; justify-content: center;
    background: var(--bg-neutral-fill); border-radius: var(--r-sm); font-size: var(--text-control);
    transition: background var(--t-fast), color var(--t-fast); }
  .tg-btn:hover { background: var(--accent-soft); color: var(--accent-primary); }
  .tg-z { height: 10px; background: var(--status-purple); border-radius: var(--r-xs); }
  .tg-grid--type { grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); }
  .tg-hidden { display: none !important; }
  .tg-empty { margin-top: 12px; font-size: var(--text-callout); color: var(--text-tertiary); }
</style>
</head>
<body class="tg">
<header class="tg-top">
  <div class="tg-head">
    <h1>Eidon 设计 Token</h1>
    <span class="tg-meta">${total} 个定义 · ${used} 个在代码里被引用 · ${total - used} 个未采用</span>
    <div class="tg-tools">
      <input class="tg-search" id="tgSearch" placeholder="搜索 token 名…" aria-label="搜索 token">
      <button class="tg-toggle" id="tgTheme" type="button">切换主题</button>
    </div>
  </div>
  <nav class="tg-nav">${nav}</nav>
</header>
<main class="tg-main">
${sections}
<p class="tg-empty" id="tgEmpty" hidden>没有匹配的 token。</p>
</main>
<script>
  // 主题切换：tokens.css 的明暗两套都挂在 [data-theme] 上
  const html = document.documentElement
  // ?only=space,radius —— 只看某几节（截图/排查用）
  const only = new URLSearchParams(location.search).get('only')
  if (only) {
    const keep = new Set(only.split(','))
    for (const s of document.querySelectorAll('.tg-section')) {
      if (!keep.has(s.id)) s.classList.add('tg-hidden')
    }
  }
  if (location.search.includes('theme=dark')) html.dataset.theme = 'dark'
  if (location.search.includes('theme=light')) html.dataset.theme = 'light'
  document.getElementById('tgTheme').addEventListener('click', () => {
    html.dataset.theme = html.dataset.theme === 'light' ? 'dark' : 'light'
  })
  // 搜索：只按 token 名过滤，命中的卡片留下，空的分组整段隐藏
  const cards = [...document.querySelectorAll('.tg-card')]
  const sections = [...document.querySelectorAll('.tg-section')]
  document.getElementById('tgSearch').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase()
    for (const c of cards) c.classList.toggle('tg-hidden', !!q && !c.dataset.name.includes(q))
    let any = false
    for (const s of sections) {
      const visible = [...s.querySelectorAll('.tg-card')].some((c) => !c.classList.contains('tg-hidden'))
      s.classList.toggle('tg-hidden', !visible)
      any = any || visible
    }
    document.getElementById('tgEmpty').hidden = any
  })
</script>
</body>
</html>
`
mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, html)
console.log(`[ok] ${total} tokens -> ${OUT}`)
console.log(`     used ${used} / unused ${total - used}`)
