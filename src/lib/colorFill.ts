/**
 * 颜色 / 填充（fill）的**纯函数**层。
 *
 * 用户 2026-10-14 给了一份取色盘设计稿，要求"完全复刻、所有颜色都复用这个"，
 * 并选了 **B：组件也加"填充"概念（渐变全覆盖）**。
 *
 * ## 值的形状（全仓统一，后面每一层都照它）
 *
 * 存的是**一条 CSS 背景值字符串**，与设计稿 `css()` 的输出同族：
 * - 纯色：`#rrggbb` / `#rrggbbaa`
 * - 全透明：`transparent`（**保留这个字面量**，因为 `PageBackground` 一直用它，见 domain/page.rs）
 * - 线性：`linear-gradient(135deg, #rrggbbaa 0%, #rrggbbaa 100%)`
 * - 径向：`radial-gradient(ellipse at center, #rrggbbaa 0%, #rrggbbaa 100%)`
 *
 * 为什么是字符串而不是结构化对象：① 它本来就是 CSS，渲染端一行 `style={{background}}`；
 * ② 与既有 `PageBackground`（`white|transparent|#hex`）同族，改动面最小；
 * ③ 后端只做长度 + 字符白名单校验、不解析语法（它不参与计算，只被原样存回）。
 * **需要解析的地方只有这里** —— 调色盘要把当前值读回成 `{mode, angle, stops[]}`。
 *
 * 数学部分照设计稿那份 JS 移植（hsv/rgb/hsl 互转、fromHex、hex），口径与它一致。
 */

/** HSV + alpha（设计稿内部就是这一套；alpha 是 0–1）。 */
export interface Hsv {
  h: number
  s: number
  v: number
  a: number
}

/** 渐变色标。 */
export interface FillStop {
  id: string
  /** 0–100 */
  pos: number
  c: Hsv
}

export type FillMode = 'solid' | 'linear' | 'radial'

/** 一份填充：模式 + 角度 + 色标（纯色只用 `stops[0]`，与设计稿一致）。 */
export interface Fill {
  mode: FillMode
  /** 线性渐变的角度（deg） */
  angle: number
  stops: FillStop[]
}

const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n))
const round = (n: number, d = 1) => Number(n.toFixed(d))

export function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  h = ((h % 360) + 360) % 360
  s /= 100
  v /= 100
  const c = v * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = v - c
  const p: [number, number, number] =
    h < 60
      ? [c, x, 0]
      : h < 120
        ? [x, c, 0]
        : h < 180
          ? [0, c, x]
          : h < 240
            ? [0, x, c]
            : h < 300
              ? [x, 0, c]
              : [c, 0, x]
  return p.map((n) => Math.round((n + m) * 255)) as [number, number, number]
}

export function rgbToHsv(r: number, g: number, b: number, a = 1): Hsv {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let h =
    d === 0
      ? 0
      : max === r
        ? 60 * (((g - b) / d) % 6)
        : max === g
          ? 60 * ((b - r) / d + 2)
          : 60 * ((r - g) / d + 4)
  h = (h + 360) % 360
  return { h, s: max ? (d / max) * 100 : 0, v: max * 100, a }
}

export function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  const l = (max + min) / 2
  let h =
    d === 0
      ? 0
      : max === r
        ? 60 * (((g - b) / d) % 6)
        : max === g
          ? 60 * ((b - r) / d + 2)
          : 60 * ((r - g) / d + 4)
  h = (h + 360) % 360
  return { h, s: d ? (d / (1 - Math.abs(2 * l - 1))) * 100 : 0, l: l * 100 }
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  h = ((h % 360) + 360) % 360
  s /= 100
  l /= 100
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  const p: [number, number, number] =
    h < 60
      ? [c, x, 0]
      : h < 120
        ? [x, c, 0]
        : h < 180
          ? [0, c, x]
          : h < 240
            ? [0, x, c]
            : h < 300
              ? [x, 0, c]
              : [c, 0, x]
  return p.map((n) => Math.round((n + m) * 255)) as [number, number, number]
}

/** `#rgb` / `#rgba` / `#rrggbb` / `#rrggbbaa` → HSV；认不出返回 null。 */
export function fromHex(s: string): Hsv | null {
  let t = s.trim().replace(/^#/, '')
  if (!/^(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(t)) return null
  if (t.length < 5)
    t = t
      .split('')
      .map((x) => x + x)
      .join('')
  return rgbToHsv(
    parseInt(t.slice(0, 2), 16),
    parseInt(t.slice(2, 4), 16),
    parseInt(t.slice(4, 6), 16),
    t.length === 8 ? parseInt(t.slice(6, 8), 16) / 255 : 1,
  )
}

/**
 * HSV → `#rrggbb`（`alpha=true` 时补 `#rrggbbaa`）。
 *
 * **小写**：仓库既有数据（`#1d2532` / `#ffffff`）与 `DEFAULT_COLOR_PRESETS` 都是小写，
 * 大小写混用会让"当前值 === 色板里那一个"这种比较失败（`aria-pressed`、色板高亮都会错）。
 * 设计稿用的是大写，但那是它自己的演示数据，以仓库口径为准。
 */
export function toHex(c: Hsv, alpha = false): string {
  const hex = hsvToRgb(c.h, c.s, c.v)
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('')
  return `#${hex}${
    alpha
      ? Math.round(c.a * 255)
          .toString(16)
          .padStart(2, '0')
      : ''
  }`
}

/** 一个色标的 CSS 颜色（带 alpha，渐变色标必须能半透明）。 */
export function rgba(c: Hsv): string {
  return `rgba(${hsvToRgb(c.h, c.s, c.v).join(', ')}, ${round(c.a, 3)})`
}

/** 纯色：全透明给字面量 `transparent`（后端与老数据都认这个），否则给十六进制。 */
export function solidCss(c: Hsv): string {
  if (c.a <= 0) return 'transparent'
  return toHex(c, c.a < 1)
}

/** 整份填充 → 一条 CSS 背景值。 */
export function cssFill(fill: Fill): string {
  if (fill.mode === 'solid') return solidCss(activeStop(fill).c)
  const list = [...fill.stops]
    .sort((a, b) => a.pos - b.pos)
    .map((s) => `${toHex(s.c, true)} ${round(s.pos)}%`)
    .join(', ')
  return fill.mode === 'linear'
    ? `linear-gradient(${round(fill.angle)}deg, ${list})`
    : `radial-gradient(ellipse at center, ${list})`
}

export function activeStop(fill: Fill): FillStop {
  return fill.stops[0]!
}

/** 默认填充（纯色白）—— 认不出的值都回落到它。 */
export function whiteFill(): Fill {
  return {
    mode: 'solid',
    angle: 135,
    stops: [{ id: 'a', pos: 0, c: { h: 0, s: 0, v: 100, a: 1 } }],
  }
}

/** 一个色标用的默认渐变（两个色标，照设计稿的种子）。 */
export function defaultGradient(mode: FillMode): Fill {
  return {
    mode,
    angle: 135,
    stops: [
      { id: 'a', pos: 0, c: fromHex('#536DE9')! },
      { id: 'b', pos: 100, c: fromHex('#C798DD')! },
    ],
  }
}

/** 把 `rgba(r, g, b, a)` / `#hex` 解析成一个 HSV；认不出返回 null。 */
function parseColor(raw: string): Hsv | null {
  const t = raw.trim()
  const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(t)
  if (m) {
    return rgbToHsv(
      clamp(Number(m[1]), 0, 255),
      clamp(Number(m[2]), 0, 255),
      clamp(Number(m[3]), 0, 255),
      m[4] == null ? 1 : clamp(Number(m[4]), 0, 1),
    )
  }
  return fromHex(t)
}

/**
 * 一条 CSS 背景值 → `Fill`。**必须能吃下自己 `cssFill` 的输出**（往返一致，有单测钉住）。
 * 认不出的一律回落到纯白 —— 与"坏数据不该让整页读不出来"同一条口径。
 */
export function parseFill(value: string): Fill {
  const raw = (value ?? '').trim()
  if (raw === '') return whiteFill()
  if (raw === 'transparent')
    return {
      mode: 'solid',
      angle: 135,
      stops: [{ id: 'a', pos: 0, c: { h: 0, s: 0, v: 0, a: 0 } }],
    }
  if (raw === 'white') return whiteFill()
  const g = /^(linear|radial)-gradient\((.*)\)$/i.exec(raw)
  if (g) {
    const mode: FillMode = g[1]!.toLowerCase() === 'linear' ? 'linear' : 'radial'
    let body = g[2]!.trim()
    let angle = 135
    const am = /^(-?[\d.]+)deg\s*,\s*/i.exec(body)
    if (am) {
      angle = Number(am[1])
      body = body.slice(am[0].length)
    }
    // `ellipse at center` 这种前缀（径向）直接跳过
    body = body.replace(/^ellipse\s+at\s+[^,]+,\s*/i, '').replace(/^circle\s+at\s+[^,]+,\s*/i, '')
    const stops: FillStop[] = []
    // 按顶层逗号切（颜色里也有逗号，所以按"出现颜色"的位置切）
    for (const part of body.split(/,(?=\s*(?:rgba?\(|#|transparent))/i)) {
      const pm = /^\s*(rgba?\([^)]*\)|#[0-9a-fA-F]{3,8}|transparent)\s*([\d.]+)?%?/i.exec(part)
      if (!pm) continue
      const c =
        pm[1]!.toLowerCase() === 'transparent' ? { h: 0, s: 0, v: 0, a: 0 } : parseColor(pm[1]!)
      if (!c) continue
      stops.push({
        id: String.fromCharCode(97 + stops.length),
        pos: pm[2] == null ? 0 : Number(pm[2]),
        c,
      })
    }
    if (stops.length >= 2) return { mode, angle, stops }
    if (stops.length === 1) return { mode: 'solid', angle: 135, stops: [{ ...stops[0]!, id: 'a' }] }
    return whiteFill()
  }
  const solid = parseColor(raw)
  return solid ? { mode: 'solid', angle: 135, stops: [{ id: 'a', pos: 0, c: solid }] } : whiteFill()
}
