/**
 * 对一个正在跑的 e2e 开发服务器（`vite.e2e.config.ts`）采一份样式快照。
 *
 * 每个状态采三样：
 * 1. **静态**：每个元素（含有内容的 ::before / ::after）全部标准属性的 computed style；
 * 2. **强制伪类**：对每个可交互元素用 CDP 强制 `:hover`、`:focus + :focus-visible`，
 *    记下它和它子树里**跟常态不一样**的属性（`--no-pseudo` 关掉）；
 * 3. 一张视口截图（报告里给人看，不参与比对）。
 *
 * 元素用**结构路径**（标签 + 同名兄弟序号）做键，不用类名：原语改 variant、类名进模块哈希时，
 * 同一个元素仍能对上，差异落在属性上，而不是变成"一个没了、一个新增"。类名只当报告里的标签。
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { CLICKS, ROUTES, THEMES, VIEWPORT } from './scenarios.mjs'

/** 强制伪类时比的属性：状态样式只会动这些。 */
const PSEUDO_PROPS = [
  'background-color',
  'background-image',
  'color',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'box-shadow',
  'opacity',
  'outline-style',
  'outline-color',
  'outline-width',
  'text-decoration-line',
  'visibility',
  'display',
  'transform',
  'filter',
  'fill',
  'stroke',
  'width',
  'height',
]

/** 关动画：采样时刻不能落在过渡中间（强制 hover 后 0ms 就读，过渡会让它读到起点值）。 */
const NO_MOTION =
  '*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}'

/** 页面内：装好取键 / 取值的工具函数（挂在 window 上，后面几次 evaluate 共用）。 */
function installHelpers() {
  /**
   * Base UI 浮层（2026-11-03 起）多出来的结构：portal 节点与 Positioner 是**透明包装**
   * （取键时当它不存在，里面的 Popup 直接算 body 的孩子 —— 与换底层前的 portal 同一个键），
   * 焦点守卫 / `aria-owns` 占位是不可见的 1px span，**整个忽略**（它们插在触发器旁边，会把兄弟的序号挤偏）。
   * 定位层自己的样式（top / transform / z-index）因此不比；Popup 上少掉的 `position: fixed` 等会照常报出来。
   */
  // 定位层认 `AnchoredLayer.module.css` 的 `.positioner` 类（2026-11-04 起不再打 `data-floating-layer`）
  const WRAPPER = (e) =>
    e.hasAttribute('data-base-ui-portal') ||
    [...e.classList].some((c) => c.replace(/_m[0-9a-f]{6}$/, '') === 'positioner')
  // Dialog（2026-11-04 起）在 portal 里垫一层透明的全屏底（`role=presentation` + `data-base-ui-inert`，
  // 没有孩子），只给外点判定用，也整个忽略
  const IGNORED = (e) =>
    e.hasAttribute('data-base-ui-focus-guard') ||
    (e.tagName === 'SPAN' && e.hasAttribute('aria-owns') && e.childElementCount === 0) ||
    (e.getAttribute('role') === 'presentation' &&
      e.hasAttribute('data-base-ui-inert') &&
      e.childElementCount === 0)
  /**
   * 模态遮罩（2026-11-04 起走 `DialogLayer`）：换底层前写在调用方的 DOM 里（嵌套的还写在上一层卡片里），
   * 之后 portal 到 body（嵌套的挂进上一层的 portal）。取键时一律当 body 的孩子、按文档顺序编号，
   * 两边同一张卡对得上；它原来的父元素里也不再数它。
   */
  const OVERLAY = (e) =>
    e.classList.contains('modal-overlay') ||
    e.classList.contains('dlg-overlay') ||
    e.classList.contains('fcard-overlay')
  const SKIP = (el) =>
    WRAPPER(el) ||
    el.closest('[data-base-ui-focus-guard]') ||
    IGNORED(el) ||
    el.closest('.boot-splash') ||
    (el.closest('svg') && el.tagName.toLowerCase() !== 'svg')
  /** 去掉透明包装后的父元素 / 子元素 */
  const parentOf = (e) => {
    if (OVERLAY(e)) return document.body
    let p = e.parentElement
    while (p && p !== document.body && WRAPPER(p)) p = p.parentElement
    return p
  }
  const kidsOf = (p) =>
    [...p.children].flatMap((c) =>
      WRAPPER(c) ? kidsOf(c) : IGNORED(c) || (OVERLAY(c) && p !== document.body) ? [] : [c],
    )
  // CSS Modules 的类名带 `_m` + 6 位路径哈希（见 vite.config.ts 的 scopedName）。
  // 两边构建可能一边哈希、一边不哈希（或哈希不同），取键与标签一律去掉这个尾巴再比。
  const bare = (c) => c.replace(/_m[0-9a-f]{6}$/, '')
  // body 的直接子元素是 #root 和各种 portal，挂载先后看时机（踩过：拖拽幽灵层时前时后），
  // 这一层用"标签 + id / 首个类名"区分；往下才纯按结构。
  // `useId` 生成的 id（`:r3:`，Base UI 挂在 Popup 上）每次渲染顺序一变就变，不算数
  const ownId = (e) => (e.id && !/^[:«]r/.test(e.id) ? e.id : '')
  const sigOf = (e) =>
    parentOf(e) === document.body
      ? e.tagName.toLowerCase() +
        (ownId(e) ? '#' + ownId(e) : e.classList[0] ? '.' + bare(e.classList[0]) : '')
      : e.tagName.toLowerCase()
  const keyOf = (el) => {
    const parts = []
    for (let e = el; e && e.nodeType === 1 && e !== document.body; e = parentOf(e)) {
      const sig = sigOf(e)
      const sibs = OVERLAY(e)
        ? [...document.querySelectorAll('.modal-overlay, .dlg-overlay, .fcard-overlay')]
        : kidsOf(parentOf(e))
      let i = 1
      for (const s of sibs) {
        if (s === e) break
        if (sigOf(s) === sig) i++
      }
      parts.unshift(sig + ':' + i)
    }
    return parts.join('>')
  }
  const labelOf = (el) =>
    el.tagName.toLowerCase() +
    [...el.classList]
      .map(bare)
      .sort()
      .map((c) => '.' + c)
      .join('')
  const hasContent = (ps) => {
    const c = ps.getPropertyValue('content')
    return c && c !== 'none' && c !== 'normal'
  }
  /** 对一组元素按 props 取值：{ key: [v…] }，伪元素键为 `key::before`。 */
  const read = (els, props) => {
    const out = {}
    for (const el of els) {
      if (SKIP(el)) continue
      const k = keyOf(el)
      const cs = getComputedStyle(el)
      out[k] = props.map((p) => cs.getPropertyValue(p))
      for (const pe of ['::before', '::after']) {
        const ps = getComputedStyle(el, pe)
        if (hasContent(ps)) out[k + pe] = props.map((p) => ps.getPropertyValue(p))
      }
    }
    return out
  }
  window.__sd = { SKIP, keyOf, labelOf, read }
}

/**
 * 页面内：静态快照。属性表取自一个干净元素：标准属性，不含 `--*`（变量的变化会体现在用它的属性上），
 * 也不含逻辑属性（`block-size`、`border-inline-*`、`inset-block-*`……）——横排 LTR 下它们与物理属性
 * 一一镜像，留着只会让每处差异报两遍。
 */
function readStatic() {
  const probe = document.createElement('div')
  document.body.appendChild(probe)
  const logical = /(^|-)(block|inline)(-|$)|^border-(start|end)-(start|end)-radius$/
  const props = [...getComputedStyle(probe)]
    .filter((p) => !p.startsWith('--') && !logical.test(p))
    .sort()
  probe.remove()
  const els = [...document.querySelectorAll('body *')]
  const values = window.__sd.read(els, props)
  const labels = {}
  for (const el of els)
    if (!window.__sd.SKIP(el)) labels[window.__sd.keyOf(el)] = window.__sd.labelOf(el)
  return { props, values, labels, mounted: !!document.querySelector('#root > *') }
}

/** 页面内：给可交互元素编号，并记下常态值（强制伪类后跟它比）。 */
function markInteractive(props) {
  let n = 0
  for (const el of document.querySelectorAll('body *')) {
    if (window.__sd.SKIP(el)) continue
    const t = el.tagName.toLowerCase()
    const interactive =
      ['button', 'a', 'input', 'select', 'textarea'].includes(t) ||
      // presentation / none 是明说"不可交互"（Base UI 的弹窗遮罩就带它），强制 :focus 没有意义
      (el.hasAttribute('role') && !['presentation', 'none'].includes(el.getAttribute('role'))) ||
      el.hasAttribute('tabindex') ||
      getComputedStyle(el).cursor === 'pointer'
    if (interactive) el.setAttribute('data-sd-i', String(n++))
  }
  window.__sdProps = props
  window.__sdRest = window.__sd.read(document.querySelectorAll('body *'), props)
  return n
}

/** 页面内：读第 i 个可交互元素（含子树）里跟常态不一样的属性。 */
function readForced(i) {
  const el = document.querySelector(`[data-sd-i="${i}"]`)
  if (!el) return null
  const now = window.__sd.read([el, ...el.querySelectorAll('*')], window.__sdProps)
  const changed = {}
  for (const k in now) {
    const rest = window.__sdRest[k] || []
    const d = {}
    let any = false
    now[k].forEach((v, j) => {
      if (v !== rest[j]) {
        d[window.__sdProps[j]] = v
        any = true
      }
    })
    if (any) changed[k] = d
  }
  return { key: window.__sd.keyOf(el), changed }
}

async function readPseudo(page, cdp) {
  const n = await page.evaluate(markInteractive, PSEUDO_PROPS)
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 })
  const out = { hover: {}, focus: {} }
  const passes = { hover: ['hover'], focus: ['focus', 'focus-visible'] }
  for (let i = 0; i < n; i++) {
    const { nodeId } = await cdp.send('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: `[data-sd-i="${i}"]`,
    })
    if (!nodeId) continue
    for (const [pass, forced] of Object.entries(passes)) {
      await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: forced })
      const r = await page.evaluate(readForced, i)
      await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] })
      if (r && Object.keys(r.changed).length) out[pass][r.key] = r.changed
    }
  }
  return { interactive: n, ...out }
}

/** 页面内：两帧之后取一个指纹（元素数 + 全部元素的几何 + 焦点在谁身上）。 */
function fingerprint() {
  return new Promise((done) =>
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const els = document.querySelectorAll('body *')
        let h = els.length
        for (const el of els) {
          const r = el.getBoundingClientRect()
          h =
            (h * 31 +
              Math.round(r.x) * 7 +
              Math.round(r.y) * 13 +
              Math.round(r.width) * 17 +
              Math.round(r.height)) |
            0
        }
        const a = document.activeElement
        done(`${h}|${a ? a.tagName + (a.getAttribute('aria-label') ?? '') + a.className : ''}`)
      }),
    ),
  )
}

/** 在页面里开 / 关一道闸：捕获阶段吞掉指针的移动与进出事件（按下、抬起、点击照常）。 */
function blockHover(on) {
  const types = ['mousemove', 'pointermove', 'mouseover', 'pointerover', 'mouseout', 'pointerout']
  const stop = (window.__sdStopHover ??= (e) => e.stopImmediatePropagation())
  for (const t of types) {
    if (on) window.addEventListener(t, stop, true)
    else window.removeEventListener(t, stop, true)
  }
}

/**
 * 等页面"停下来"：连续 3 次指纹相同才采样。固定等待在并行负载下不够（踩过：
 * 浮层定位、菜单接管焦点晚了一拍，同一份代码两次跑出不同的 top / :focus 边框）。
 */
async function settle(page, max = 4000) {
  const t0 = Date.now()
  let prev = ''
  let same = 0
  while (Date.now() - t0 < max) {
    const fp = await page.evaluate(fingerprint)
    same = fp === prev ? same + 1 : 0
    if (same >= 2) return
    prev = fp
    await page.waitForTimeout(100)
  }
}

const slug = (s) => s.replace(/[^\w一-鿿]+/g, '_').replace(/^_|_$/g, '')

/**
 * 把路由按状态数（1 + 点击场景数）贪心分给 n 个 worker。分法只看场景表，
 * 基线和当前分得一模一样——同一路由前面跑过什么（localStorage 里留下什么）两边一致。
 */
function partition(routes, n) {
  const buckets = Array.from({ length: n }, () => ({ w: 0, routes: [] }))
  const weighted = routes
    .map((r) => ({ r, w: 1 + (CLICKS[r]?.length ?? 0) }))
    .sort((a, b) => b.w - a.w)
  for (const { r, w } of weighted) {
    const b = buckets.reduce((m, x) => (x.w < m.w ? x : m))
    b.w += w
    b.routes.push(r)
  }
  return buckets.map((b) => b.routes).filter((rs) => rs.length)
}

/**
 * @param {{ baseURL: string, shotsDir: string, pseudo: boolean, only?: string[], workers?: number, log?: (s: string) => void }} opts
 * @returns {Promise<{ states: Record<string, any>, missingTargets: string[], errors: Record<string, string[]> }>}
 */
export async function snapshot({ baseURL, shotsDir, pseudo, only, workers = 3, log = () => {} }) {
  mkdirSync(shotsDir, { recursive: true })
  const browser = await chromium.launch({
    // 本机用系统 Chrome（与 playwright.config.ts 同口径）；mock keychain 防止 macOS 弹钥匙串
    ...(process.env['CI'] ? {} : { channel: 'chrome' }),
    headless: true,
    args: ['--use-mock-keychain', '--password-store=basic'],
  })
  const states = {}
  const missingTargets = []
  const errors = {}
  const routes = only?.length ? ROUTES.filter((r) => only.includes(r)) : ROUTES
  try {
    // 每个 worker 一个独立 context（localStorage 互不影响）
    await Promise.all(
      partition(routes, workers).map(async (rs) => {
        const ctx = await browser.newContext({ viewport: VIEWPORT, reducedMotion: 'reduce' })
        await runRoutes({
          ctx,
          routes: rs,
          baseURL,
          shotsDir,
          pseudo,
          log,
          states,
          missingTargets,
          errors,
        })
      }),
    )
  } finally {
    await browser.close()
  }
  return { states, missingTargets, errors }
}

async function runRoutes({
  ctx,
  routes,
  baseURL,
  shotsDir,
  pseudo,
  log,
  states,
  missingTargets,
  errors,
}) {
  const page = await ctx.newPage()
  const cdp = await ctx.newCDPSession(page)
  // 页面报错 / 资源 4xx-5xx，记在当时所在的状态上（两边都有 = 旧 bug，只一边有 = 差异）
  let at = ''
  const addError = (msg) => {
    if (!(errors[at] ??= []).includes(msg)) errors[at].push(msg)
  }
  page.on('pageerror', (e) => addError(`pageerror: ${e.message}`))
  page.on('response', (r) => {
    if (r.status() >= 400) addError(`${r.status()} ${r.url().replace(baseURL, '')}`)
  })

  // 真鼠标停在哪，哪就是 :hover。悬停态交给强制伪类那一遍比，静态快照里鼠标一律挪到左上角
  // （踩过：点完 Select 鼠标留在触发器上，浮层有时盖住它有时没盖住，边框色两次不一样）
  const parkMouse = () => page.mouse.move(0, 0)
  const open = async (route, theme) => {
    await parkMouse()
    await page.goto(baseURL + route, { waitUntil: 'networkidle' })
    // 启动闪屏至少挂 1.3s（AppShell 的 MIN_SPLASH_MS）再淡出：不拿掉的话点击会被它挡住、
    // 等它淡出才落下，浮层高度 / 焦点随时机变（踩过）。两边同样直接拿掉，AppShell 之后再 remove 是空操作
    await page.evaluate(() => document.getElementById('boot-splash')?.remove())
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme)
    await page.addStyleTag({ content: NO_MOTION })
    await page.evaluate(() => document.fonts.ready)
    await settle(page)
  }
  const record = async (name) => {
    await page.evaluate(installHelpers)
    const st = await page.evaluate(readStatic)
    const shot = slug(name) + '.png'
    await page.screenshot({ path: join(shotsDir, shot) })
    if (pseudo) {
      await cdp.send('DOM.enable')
      await cdp.send('CSS.enable')
      st.pseudo = await readPseudo(page, cdp)
    }
    st.shot = shot
    states[name] = st
  }

  for (const route of routes) {
    const t0 = Date.now()
    for (const theme of THEMES) {
      at = `${route} [${theme}]`
      await open(route, theme)
      await record(at)
      for (const entry of CLICKS[route] ?? []) {
        const steps = [entry].flat()
        const name = `${route} [${theme}] +${steps.map((x) => x.name ?? x).join(' › ')}`
        at = name
        await open(route, theme)
        let found = true
        for (const step of steps) {
          const target = page
            .locator(
              step.css ??
                `:is(button,[role=button])[aria-label="${step}"], :is(button,[role=button]):has-text("${step}")`,
            )
            .first()
          if (!(await target.count())) {
            found = false
            break
          }
          if (step.hover) {
            // 悬停说明这类"鼠标停着才有"的状态：鼠标留在目标上，直到下一次 open 才挪开
            await target.hover({ timeout: 2000 }).catch(() => {})
            await settle(page)
            continue
          }
          // 点击到挪开鼠标之间，页面收不到移动 / 进出事件：浮层弹出来正好盖住光标时，Chrome 会补发一次
          // mousemove，菜单把光标下那一行设成高亮（React 状态，挪开鼠标也不会退）；补发和挪鼠标谁先到
          // 看负载（踩过：`/settings`「浅色代码主题」的下拉向上展开盖住触发器，选项高亮底色时有时无）
          await page.evaluate(blockHover, true)
          await target.click({ timeout: 2000, button: step.button ?? 'left' }).catch(() => {})
          await parkMouse()
          await page.waitForTimeout(150)
          await page.evaluate(blockHover, false)
          await settle(page)
        }
        if (!found) {
          missingTargets.push(name)
          continue
        }
        await record(name)
      }
    }
    log(`${route}  ${((Date.now() - t0) / 1000).toFixed(1)}s`)
  }
  await ctx.close()
}
