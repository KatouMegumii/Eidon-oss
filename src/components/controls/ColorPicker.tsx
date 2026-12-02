import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  DEFAULT_COLOR_PRESETS,
  PALETTE_GLOBAL_KEY,
  paletteFor,
  usePalette,
  useRecentColors,
} from '../../lib/colorHistory'
import {
  activeStop,
  cssFill,
  defaultGradient,
  fromHex,
  hslToRgb,
  hsvToRgb,
  parseFill,
  rgbToHsl,
  rgbToHsv,
  rgba,
  solidCss,
  toHex,
  type Fill,
  type FillMode,
  type FillStop,
  type Hsv,
} from '../../lib/colorFill'
import { NumberField } from './NumberField'
import { Tabs } from './Tabs'
import { X } from 'lucide-react'
import { ConfirmDialog } from '../modals/ConfirmDialog'
import { AnchoredLayer } from './AnchoredLayer'
import { productRootOf } from './productRoot'
import { lockDrag, unlockDrag } from '../../lib/splitterDrag'

/**
 * ColorPicker —— **全仓唯一的取色盘**，按设计稿
 * 取色盘设计稿 1:1 复刻。
 *
 * 用户 2026-10-14："完全按照这个设计稿来复刻，所有的颜色都复用这个，然后里面的实际功能，
 * 你帮我接入生效"，并选了 **B：组件也加"填充"概念（渐变全覆盖）**。
 *
 * 结构（与设计稿一一对应）：
 * ```
 * .picker
 * ├ .picker-head      「填充」+ [复制][关闭]
 * ├ .picker-body
 * │  ├ .mode-tabs     纯色 / 线性渐变 / 径向渐变
 * │  ├ .sv            自绘饱和度×明度（.white/.black 叠层 + 圆点）
 * │  ├ .sliders       [吸管] + 色相条 + 透明条（棋盘格 + .alpha-fill）
 * │  ├ .value-row     [格式 select HEX/RGB/HSL/HSV] + 通道输入 + 透明度%
 * │  ├ .channel-labels
 * │  ├ .error
 * │  └ .gradient-section  渐变色标 + 删除 + 位置[scrub] + 角度[scrub]
 * ├ .palette-section 「项目色板」+[＋添加当前颜色] + 最近使用
 * └ .picker-foot     提示 + 当前值
 * ```
 *
 * ## 三处**故意**偏离设计稿
 *
 * 1. **撤销重做不搬进来**：原稿组件自带 `history/future`，但仓库的撤销栈在**页面层**
 *    （`commitEdit`）。搬进来会有两套撤销互相打架 —— 同一个动作按两下 ⌘Z 才退回去。
 *    所以这里只在 `onChange(value, commit)` 上交代"拖动中 / 落定"，由宿主决定怎么进撤销栈。
 * 2. **`.error` 只在真的有错时出**：原稿常驻一行 9px 红字占位（`min-height:14px`），
 *    那是给演示页留的。这里按「少写文字」（`docs/ENGINEERING.md` §5）——没错误就不占那一行。
 * 3. **自绘而不是 react-colorful**：设计稿有自己一套 DOM（`.sv` / `.white` / `.black` /
 *    `.sv-pointer` / `.track`），要 1:1 就得自己画。指针数学很小（两行 `clamp`），
 *    而换来的是一份**没有第三方取色依赖**的实现（`react-colorful` 已从依赖里去掉）。
 */
export interface ColorPickerProps {
  /** 当前值：一条 CSS 背景值（`#rrggbb` / `transparent` / `linear-gradient(…)` / …） */
  value: string
  /** 拖动过程中也会回调（`commit=false`）；松手 / 输入完成是 `commit=true` */
  onChange: (value: string, commit: boolean) => void
  /** 无障碍名字与浮层标题（面板头部那行文字） */
  label: string
  /** 触发按钮里的内容（不给就画一个色块） */
  children?: React.ReactNode
  /** 触发按钮的 className（默认 `color-swatch-btn`） */
  className?: string
  /** 触发按钮上的悬浮说明（不给就用 label） */
  tooltip?: string
  /** 预设常用色（不给就用 `DEFAULT_COLOR_PRESETS`） */
  presets?: string[]
  /** 允许渐变吗（默认允许；画布背景 / 节点填充都开） */
  gradient?: boolean
  /**
   * **项目色板**按哪个 key 存 —— 工作台传 `projectId`，于是项目 A 的色板与项目 B 分开。
   * 不给就走全局兜底那一格（组件单独用也能工作）。
   */
  paletteKey?: string
}

/** 通道格式（照设计稿那四档）。 */
type Format = 'hex' | 'rgb' | 'hsl' | 'hsv'

let seq = 0
const nextStopId = () => `stop-${++seq}`

export function ColorPicker({
  value,
  onChange,
  label,
  children,
  className = 'color-swatch-btn',
  tooltip,
  presets = DEFAULT_COLOR_PRESETS,
  gradient = true,
  paletteKey = PALETTE_GLOBAL_KEY,
}: ColorPickerProps) {
  const [open, setOpen] = useState(false)
  const [format, setFormat] = useState<Format>('hex')
  const [error, setError] = useState('')
  /** 复制完给个反馈（图标变对号 + 提示改字），约 1.2s 后复原 —— 用户 2026-10-14：
   *  "这个复制，完成后变成对号之类的，给用户一点反馈"。 */
  const [copied, setCopied] = useState(false)
  const copyTimer = useRef<number | null>(null)
  const [activeId, setActiveId] = useState('a')
  const rootRef = useRef<HTMLSpanElement | null>(null)
  const btnRef = useRef<HTMLButtonElement | null>(null)
  /**
   * 面板**挂到产品根里**（画布 = `.dash` 那个 `[data-product]` 节点）、由 `AnchoredLayer`（Base UI）定位（用户 2026-10-14：
   * "使用的方法应该是颜色，点击颜色，出现下拉框，或者弹窗，而不是直接在下拉框或者侧边栏里
   * 做一整套这个玩楞"）。
   *
   * 为什么不能就地渲染：右栏的内容区是**滚动容器**，工具栏下拉的定位层带 transform ——
   * 留在它们里面会被裁掉 / 被当成定位基准（表现就是"整套调色盘长在侧边栏里、还看不到下半截"）。
   * 为什么不挂 body：工作台样式整份限定在 `.dash` 之下，portal 到 body 会掉样式（`docs/ENGINEERING.md` §4.3）。
   * 所以打开那一刻找产品根（`productRootOf`，共享组件不认 `.dash` 这个类名）；不在产品里（单测）就退回 body。
   */
  const [host, setHost] = useState<HTMLElement | null>(null)
  /** 拖动中那一份（松手才 commit）—— 面板里的即时反馈读它，不再回读 `value` */
  const [draft, setDraft] = useState<Fill | null>(null)

  const fill = useMemo(() => draft ?? parseFill(value), [draft, value])
  const stop = fill.stops.find((s) => s.id === activeId) ?? activeStop(fill)
  const recent = useRecentColors((s) => s.recent)
  const pushRecent = useRecentColors((s) => s.push)
  /** **项目色板**（用户自己攒的、按项目分开、落 localStorage）—— 不是那排写死的默认色。 */
  const byProject = usePalette((s) => s.byProject)
  const addToPalette = usePalette((s) => s.add)
  const removeFromPalette = usePalette((s) => s.remove)
  /** 删除模式：色块上出现"圆圈叉"，点它再弹确认（用户 2026-10-14：
   *  "点击后颜色上面出现圆圈叉叉可以删掉一些，避免越加越多，删除前弹窗确认"）。 */
  const [deleting, setDeleting] = useState(false)
  /** 待确认删除的颜色（弹窗确认后才真的删） */
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const palette = paletteFor(byProject, paletteKey)

  const close = useCallback(() => {
    setOpen(false)
    setDraft(null)
    setPendingDelete(null)
  }, [])

  // 换了个值（或换了组件）→ 丢掉草稿、把活动色标拉回第一个
  useEffect(() => {
    setDraft(null)
    setActiveId('a')
  }, [value])

  useEffect(
    () => () => {
      if (copyTimer.current != null) window.clearTimeout(copyTimer.current)
    },
    [],
  )

  /** 拖动中：只更新面板（`commit=false`）；落定：写历史 + 交给上层（`commit=true`）。 */
  const live = (next: Fill) => {
    setDraft(next)
    onChange(cssFill(next), false)
  }
  const commit = (next: Fill) => {
    setDraft(null)
    const css = cssFill(next)
    pushRecent(css)
    onChange(css, true)
  }

  /** 改**活动色标**的颜色（SV / 色相 / 透明条都走它）。 */
  const setColor = (patch: Partial<Hsv>, done: boolean) => {
    const next: Fill = {
      ...fill,
      stops: fill.stops.map((s) => (s.id === stop.id ? { ...s, c: { ...s.c, ...patch } } : s)),
    }
    if (done) commit(next)
    else live(next)
  }

  const setStopPos = (pos: number, done: boolean) => {
    const next: Fill = {
      ...fill,
      stops: fill.stops.map((s) =>
        s.id === stop.id ? { ...s, pos: Math.max(0, Math.min(100, pos)) } : s,
      ),
    }
    if (done) commit(next)
    else live(next)
  }

  const setAngle = (angle: number, done: boolean) => {
    const next: Fill = { ...fill, angle: Math.max(0, Math.min(360, angle)) }
    if (done) commit(next)
    else live(next)
  }

  const setMode = (mode: FillMode) => {
    if (mode === fill.mode) return
    // 从纯色切到渐变：给两个色标（当前色 → 设计稿的种子第二色）；切回纯色：只留第一个
    const next: Fill =
      mode === 'solid'
        ? { ...fill, mode, stops: [fill.stops[0]!] }
        : fill.stops.length >= 2
          ? { ...fill, mode }
          : defaultGradient(mode)
    commit(next)
    setActiveId(next.stops[0]!.id)
  }

  const rgb = hsvToRgb(stop.c.h, stop.c.s, stop.c.v)
  const hsl = rgbToHsl(...rgb)

  return (
    <span className="color-picker" ref={rootRef}>
      <button
        ref={btnRef}
        type="button"
        className={className}
        data-tooltip={tooltip ?? label}
        aria-label={label}
        aria-expanded={open}
        onClick={() => {
          setHost(productRootOf(rootRef.current))
          setOpen((v) => !v)
        }}
      >
        {children ?? (
          <i className="color-picker__swatch" style={swatchBg(value)} aria-hidden="true" />
        )}
      </button>

      <AnchoredLayer
        anchorRef={btnRef}
        container={host ?? undefined}
        layerClassName="picker-layer"
        open={open}
        // 删除确认开着时不关：Esc / 点遮罩归那张弹窗（它是面板的 React 子孙，点它本来就不算点外面）
        onClose={() => {
          if (!pendingDelete) close()
        }}
        // 面板在 document 上听 Esc 并截住冒泡，弹窗等不到 window 上那一下 —— 确认开着时由面板替它关
        onEscape={() => {
          if (!pendingDelete) return false
          setPendingDelete(null)
          return true
        }}
        className="picker"
        // 照设计稿：面板右缘对齐触发器、往左下展开；下面放不下就整块上移（不翻面），
        // 面板自己不滚动，所以不压高度上限（压了会截掉下半截）；边界取窗口（理由见 `boundary`）
        align="end"
        sideOffset={6}
        collision="shift"
        boundary="viewport"
        maxWidth={null}
        maxHeight={null}
        role="dialog"
        ariaLabel={label}
      >
        <div className="picker-head">
          <span>{label}</span>
          <div className="picker-head__actions">
            <button
              type="button"
              className={`icon-button${copied ? ' active' : ''}`}
              data-tooltip={copied ? '已复制' : '复制 CSS'}
              aria-label={copied ? `已复制 ${label} CSS` : `复制 ${label} CSS`}
              onClick={() => {
                // 复制的就是**整条 CSS 值**：纯色给 #rrggbbaa、渐变给 linear-gradient(...)
                const text = isTransparent(fill) ? 'transparent' : cssFill(fill)
                void Promise.resolve(navigator.clipboard?.writeText(text))
                  .then(() => {
                    setCopied(true)
                    if (copyTimer.current != null) window.clearTimeout(copyTimer.current)
                    copyTimer.current = window.setTimeout(() => setCopied(false), 1200)
                  })
                  .catch(() => undefined)
              }}
            >
              {copied ? <DbIconCheck /> : <DbIconCopy />}
            </button>
            <button
              type="button"
              className="icon-button"
              data-tooltip="关闭"
              aria-label="关闭"
              onClick={close}
            >
              <DbIconClose />
            </button>
          </div>
        </div>

        <div className="picker-body">
          {gradient && (
            <Tabs
              className="mode-tabs"
              ariaLabel="填充类型"
              value={fill.mode}
              onChange={setMode}
              items={[
                { id: 'solid', label: '纯色' },
                { id: 'linear', label: '线性渐变' },
                { id: 'radial', label: '径向渐变' },
              ]}
            />
          )}

          {/* 饱和度 × 明度：底色 = 当前色相的纯色，上面叠白（横向）与黑（纵向） */}
          <SvArea
            hue={stop.c.h}
            s={stop.c.s}
            v={stop.c.v}
            onPick={(s, v, done) => setColor({ s, v }, done)}
          />

          <div className="sliders">
            {/* 吸管走原生 `EyeDropper`；**没有这个 API 就不画**（没实现的不许看着能点）。
                  macOS 的 WebView 目前就没有，所以那边看不到它 —— 这是按规矩办的，不是漏做。 */}
            {hasEyeDropper() && (
              <button
                type="button"
                className="icon-button picker-eye"
                data-tooltip="吸管取色"
                aria-label="吸管取色"
                onClick={() => {
                  const Ctor = eyeDropperCtor()
                  if (!Ctor) return
                  void new Ctor()
                    .open()
                    .then((r) => {
                      const c = fromHex(r.sRGBHex)
                      if (c) setColor({ h: c.h, s: c.s, v: c.v }, true)
                    })
                    .catch(() => undefined)
                }}
              >
                <DbIconEyedropper />
              </button>
            )}
            <div className="slider-stack">
              <div className="track track--hue">
                <input
                  type="range"
                  min={0}
                  max={360}
                  step={0.1}
                  value={stop.c.h}
                  aria-label="色相"
                  onChange={(e) => setColor({ h: Number(e.target.value) }, false)}
                  onPointerUp={() => commit(fill)}
                  onBlur={() => commit(fill)}
                />
              </div>
              <div className="track checker">
                <div
                  className="alpha-fill"
                  style={{
                    background: `linear-gradient(to right, ${rgba({ ...stop.c, a: 0 })}, ${rgba({ ...stop.c, a: 1 })})`,
                  }}
                />
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={0.1}
                  value={Math.round(stop.c.a * 1000) / 10}
                  aria-label="透明度"
                  onChange={(e) => setColor({ a: Number(e.target.value) / 100 }, false)}
                  onPointerUp={() => commit(fill)}
                  onBlur={() => commit(fill)}
                />
              </div>
            </div>
          </div>

          <div className="value-row">
            <select
              className="format"
              aria-label="颜色格式"
              value={format}
              onChange={(e) => {
                setFormat(e.target.value as Format)
                setError('')
              }}
            >
              <option value="hex">HEX</option>
              <option value="rgb">RGB</option>
              <option value="hsl">HSL</option>
              <option value="hsv">HSV</option>
            </select>
            <Channels
              format={format}
              c={stop.c}
              rgb={rgb}
              hsl={hsl}
              onCommit={(patch) => {
                setError('')
                setColor(patch, true)
              }}
              onError={setError}
            />
            <div className="alpha-input">
              {/* 跟数字框同一套（可拖动调值）—— 用户 2026-10-14："100% 那个输入框，
                    也改成 Scrubbable Number Input" */}
              <NumberField
                variant="panel"
                bare
                value={Math.round(stop.c.a * 1000) / 10}
                min={0}
                max={100}
                label="透明度"
                ariaLabel="透明度百分比"
                scrub={0.5}
                onValue={(v, done) => setColor({ a: v / 100 }, done)}
              />
              <span>%</span>
            </div>
          </div>
          {error && (
            <div className="error" role="status">
              {error}
            </div>
          )}

          {fill.mode !== 'solid' && (
            <div className="gradient-section">
              <div className="sub-head">
                <span>渐变色标</span>
                <button
                  type="button"
                  className="icon-button"
                  data-tooltip={
                    fill.stops.length <= 2
                      ? '删除选中的色标（至少保留两个，先在渐变条上点一下加一个）'
                      : '删除选中的色标'
                  }
                  aria-label="删除色标"
                  disabled={fill.stops.length <= 2}
                  onClick={() => {
                    const next: Fill = {
                      ...fill,
                      stops: fill.stops.filter((s) => s.id !== stop.id),
                    }
                    commit(next)
                    setActiveId(next.stops[0]!.id)
                  }}
                >
                  <DbIconTrash />
                </button>
              </div>
              <div
                className="gradient-track checker"
                onPointerDown={(e) => {
                  // 起手就拦默认行为 + 上锁：不加这一条，在渐变条上按下拖动会把面板里的文字选蓝
                  if (e.button !== 0) return
                  e.preventDefault()
                  lockDrag('canvas')
                }}
                onPointerUp={() => unlockDrag()}
                onPointerCancel={() => unlockDrag()}
                onClick={(e) => {
                  // 点空白 = 在该位置插一个**插值出来**的色标（照设计稿）
                  if ((e.target as HTMLElement).closest('.stop')) return
                  if (fill.stops.length >= 8) return
                  const r = e.currentTarget.getBoundingClientRect()
                  const pos = Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100))
                  const sorted = [...fill.stops].sort((a, b) => a.pos - b.pos)
                  let left = sorted[0]!
                  let right = sorted[sorted.length - 1]!
                  for (let i = 0; i < sorted.length - 1; i++) {
                    if (pos >= sorted[i]!.pos && pos <= sorted[i + 1]!.pos) {
                      left = sorted[i]!
                      right = sorted[i + 1]!
                      break
                    }
                  }
                  const t = left.pos === right.pos ? 0 : (pos - left.pos) / (right.pos - left.pos)
                  const a = hsvToRgb(left.c.h, left.c.s, left.c.v)
                  const b = hsvToRgb(right.c.h, right.c.s, right.c.v)
                  const mixed = a.map((n, i) => n + (b[i]! - n) * t) as [number, number, number]
                  const id = nextStopId()
                  commit({
                    ...fill,
                    stops: [
                      ...fill.stops,
                      {
                        id,
                        pos,
                        c: rgbToHsv(...mixed, left.c.a + (right.c.a - left.c.a) * t),
                      },
                    ],
                  })
                  setActiveId(id)
                }}
              >
                <div
                  className="gradient-fill"
                  style={{
                    background: `linear-gradient(to right, ${[...fill.stops]
                      .sort((a, b) => a.pos - b.pos)
                      .map((s) => `${rgba(s.c)} ${s.pos}%`)
                      .join(', ')})`,
                  }}
                />
                <div className="stop-handles">
                  {fill.stops.map((s) => (
                    <StopHandle
                      key={s.id}
                      stop={s}
                      active={s.id === stop.id}
                      onSelect={() => setActiveId(s.id)}
                      onMove={(pos, done) => {
                        setActiveId(s.id)
                        const next: Fill = {
                          ...fill,
                          stops: fill.stops.map((x) => (x.id === s.id ? { ...x, pos } : x)),
                        }
                        if (done) commit(next)
                        else live(next)
                      }}
                    />
                  ))}
                </div>
              </div>
              {/* 色标位置 / 渐变角度：**两个字段并成一行**（两列），单位放在输入框**里面靠右**。
                    控件复用全仓那个可拖动数字框（`NumberField bare`）——
                    用户 2026-10-14："这俩一行显示呗，然后单位放到输入框里靠右行不行？" */}
              <div className="grad-inputs">
                <div className="grad-field">
                  <span className="field-label">色标位置</span>
                  <div className="unit-field">
                    <NumberField
                      variant="panel"
                      bare
                      value={Math.round(stop.pos * 10) / 10}
                      min={0}
                      max={100}
                      label="色标位置"
                      ariaLabel="色标位置"
                      scrub={0.5}
                      onValue={(v, done) => setStopPos(v, done)}
                    />
                    <span className="unit">%</span>
                  </div>
                </div>
                <div className="grad-field">
                  <span className="field-label">渐变角度</span>
                  <div className="unit-field">
                    <NumberField
                      variant="panel"
                      bare
                      value={Math.round(fill.angle)}
                      min={0}
                      max={360}
                      label="渐变角度"
                      ariaLabel="渐变角度"
                      scrub={1}
                      disabled={fill.mode !== 'linear'}
                      onValue={(v, done) => setAngle(v, done)}
                    />
                    <span className="unit">°</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="palette-section">
          <div className="palette-head">
            <span>项目色板</span>
            <div className="palette-head__actions">
              {/* 两枚 icon only（用户 2026-10-14："右上角这个 + 变成 icon only 然后 hover 显示详细，
                    然后同一行右加一个删除的 icon"）。详细说明走 `data-tooltip`（hover 才出）。 */}
              <button
                type="button"
                className="icon-button palette-add"
                data-tooltip="把当前颜色加进项目色板"
                aria-label="添加当前颜色"
                onClick={() => {
                  // 加到**项目色板**（原来错写成 push 到最近使用，所以"加什么都进不去色板"）
                  const css = solidCss(stop.c)
                  addToPalette(paletteKey, css)
                  pushRecent(css)
                }}
              >
                <DbIconPlus />
              </button>
              <button
                type="button"
                /* 删除类控件走**危险档**（`docs/ENGINEERING.md` §5.3：垃圾桶这种"非 ✕ 文字"的删除控件
                     也用同一套红字 / hover 红底红字）。进删除模式时保留红字但点亮底色。 */
                className={`icon-button icon-button--danger palette-del${deleting ? ' active' : ''}`}
                data-tooltip={deleting ? '退出删除' : '删除色板里的颜色'}
                aria-label={deleting ? '退出删除' : '删除色板里的颜色'}
                aria-pressed={deleting}
                onClick={() => setDeleting((v) => !v)}
              >
                <DbIconTrash />
              </button>
            </div>
          </div>
          <div className="swatches" role="group" aria-label={`${label} 项目色板`}>
            {(palette.length > 0 ? palette : presets).map((p) => (
              <div className="swatch-wrap" key={p}>
                <button
                  type="button"
                  className="swatch checker"
                  style={{ '--c': p } as React.CSSProperties}
                  aria-label={`选择颜色 ${p}`}
                  aria-pressed={value === p}
                  onClick={() => {
                    // 删除模式下点色块本身不改颜色（避免误操作），只有那枚叉能删
                    if (deleting) return
                    const c = fromHex(p)
                    if (!c) return
                    commit({
                      ...fill,
                      mode: 'solid',
                      stops: [{ id: stop.id, pos: 0, c: { ...c, a: stop.c.a } }],
                    })
                  }}
                />
                {deleting && (
                  <button
                    type="button"
                    className="swatch-del"
                    data-tooltip={`删除 ${p}`}
                    aria-label={`删除色板颜色 ${p}`}
                    onClick={() => setPendingDelete(p)}
                  >
                    <X size={9} aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}
          </div>
          {recent.length > 0 && (
            <>
              <div className="recent-label">最近使用</div>
              <div className="recent" role="group" aria-label={`${label} 最近使用`}>
                {recent.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className="swatch checker"
                    style={{ '--c': c } as React.CSSProperties}
                    aria-label={`最近用过 ${c}`}
                    onClick={() => {
                      const next = parseFill(c)
                      commit({ ...next, angle: fill.angle })
                      setActiveId(next.stops[0]!.id)
                    }}
                  />
                ))}
              </div>
            </>
          )}
        </div>

        {/* 删除确认：用仓库**通用那个** `ConfirmDialog`（它建在共享 `Modal` 上，自带
          role/aria/遮罩点击/Esc/标题图标那一整套）—— 用户 2026-10-14：
          "你这也不是通用确认弹窗的样式啊，你看看别的地方的，然后名称从色板中删除颜色"。
          颜色信息走 `message`（色块 + 十六进制）。 */}
        {/* ⚠️ 必须挂出去：定位层带 transform、面板 `overflow:hidden`，而遮罩是 `position:fixed; inset:0`
            —— 留在面板里会被**裁成一小块**。`container={host}` 挂到产品根：既逃出裁剪、又保住 `.dash`
            那套样式。它写在面板的 React 树**里面**：点弹窗不算点外面（调色盘与外层的工具栏下拉都不关）。 */}
        {pendingDelete && host && (
          <ConfirmDialog
            container={host}
            title="从色板中删除颜色"
            danger
            confirmLabel="删除"
            message={<DeleteColorMessage color={pendingDelete} />}
            onClose={() => setPendingDelete(null)}
            onConfirm={() => {
              removeFromPalette(paletteKey, pendingDelete)
              setPendingDelete(null)
            }}
          />
        )}
      </AnchoredLayer>
    </span>
  )
}

/**
 * 删除确认的正文：句式照仓库那张通用确认弹窗（"删除 1 个数据集：此操作不可恢复。"）——
 * 只是把"哪一个"说具体：色块 + 十六进制。用户 2026-10-14：
 * "wording 应该是删除一个颜色：具体的哪个，此操作不可恢复"。
 */
function DeleteColorMessage({ color }: { color: string }) {
  return (
    <span className="confirm-color">
      <span>删除 1 个颜色：</span>
      <i className="confirm-color__chip" style={{ background: color }} />
      <span>{color}</span>
      <span>，此操作不可恢复。</span>
    </span>
  )
}

/** 触发器上的色块：渐变要整条铺出来，透明用棋盘格。 */
function swatchBg(value: string): React.CSSProperties {
  if (value === 'transparent') return {}
  return { background: value === 'white' ? '#ffffff' : value }
}

type EyeDropperCtor = new () => { open: () => Promise<{ sRGBHex: string }> }

function eyeDropperCtor(): EyeDropperCtor | null {
  if (typeof window === 'undefined') return null
  return (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper ?? null
}

function hasEyeDropper(): boolean {
  return eyeDropperCtor() !== null
}

function isTransparent(fill: Fill): boolean {
  return fill.mode === 'solid' && activeStop(fill).c.a <= 0
}

/** 饱和度 × 明度区域（自绘；指针数学就两行 `clamp`）。 */
function SvArea({
  hue,
  s,
  v,
  onPick,
}: {
  hue: number
  s: number
  v: number
  onPick: (s: number, v: number, done: boolean) => void
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const dragging = useRef(false)
  const pick = (clientX: number, clientY: number, done: boolean) => {
    const r = ref.current?.getBoundingClientRect()
    if (!r || r.width === 0) return
    onPick(
      Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100)),
      Math.max(0, Math.min(100, 100 - ((clientY - r.top) / r.height) * 100)),
      done,
    )
  }
  return (
    <div
      ref={ref}
      className="sv"
      role="slider"
      tabIndex={0}
      aria-label="饱和度与明度，左右调整饱和度，上下调整明度"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(s)}
      aria-valuetext={`饱和度 ${Math.round(s)}%，明度 ${Math.round(v)}%`}
      style={{ background: `hsl(${hue}, 100%, 50%)` }}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        // `docs/ENGINEERING.md` §4.2：**按下那一刻**就拦默认行为，否则一路把文字选蓝
        e.preventDefault()
        lockDrag('canvas')
        dragging.current = true
        // 捕获只是锦上添花（jsdom 没有这个 API）：真机上不丢指针流，没有也不影响拖动
        e.currentTarget.setPointerCapture?.(e.pointerId)
        pick(e.clientX, e.clientY, false)
      }}
      onPointerMove={(e) => {
        if (!dragging.current) return
        pick(e.clientX, e.clientY, false)
      }}
      onPointerUp={(e) => {
        if (!dragging.current) return
        dragging.current = false
        unlockDrag()
        pick(e.clientX, e.clientY, true)
      }}
      onPointerCancel={() => {
        dragging.current = false
        unlockDrag()
      }}
    >
      <div className="sv-white" />
      <div className="sv-black" />
      <div className="sv-pointer" style={{ left: `${s}%`, top: `${100 - v}%` }} />
    </div>
  )
}

/** 渐变色标把手（拖动改位置）。 */
function StopHandle({
  stop,
  active,
  onSelect,
  onMove,
}: {
  stop: FillStop
  active: boolean
  onSelect: () => void
  onMove: (pos: number, done: boolean) => void
}) {
  const trackRef = useRef<HTMLElement | null>(null)
  const move = (clientX: number, done: boolean) => {
    const r = (
      trackRef.current?.closest('.gradient-track') as HTMLElement | null
    )?.getBoundingClientRect()
    if (!r || r.width === 0) return
    onMove(Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100)), done)
  }
  return (
    <button
      ref={trackRef as React.Ref<HTMLButtonElement>}
      type="button"
      className={`stop${active ? ' active' : ''}`}
      style={{ left: `${stop.pos}%`, background: rgba(stop.c) }}
      title={`色标 ${Math.round(stop.pos)}%`}
      role="slider"
      aria-label="渐变色标位置"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(stop.pos)}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        lockDrag('canvas')
        onSelect()
        e.currentTarget.setPointerCapture?.(e.pointerId)
      }}
      onPointerMove={(e) => {
        // 没有指针捕获能力的宿主（jsdom）退化成"跟着 move 走"，不要在测试里炸掉
        if (e.currentTarget.hasPointerCapture && !e.currentTarget.hasPointerCapture(e.pointerId))
          return
        move(e.clientX, false)
      }}
      onPointerUp={(e) => {
        unlockDrag()
        move(e.clientX, true)
      }}
      onPointerCancel={() => unlockDrag()}
    />
  )
}

/** 通道输入（HEX/RGB/HSL/HSV 四档，照设计稿那套换算与红字提示）。 */
function Channels({
  format,
  c,
  rgb,
  hsl,
  onCommit,
  onError,
}: {
  format: Format
  c: Hsv
  rgb: [number, number, number]
  hsl: { h: number; s: number; l: number }
  onCommit: (patch: Partial<Hsv>) => void
  onError: (msg: string) => void
}) {
  const labels =
    format === 'hex'
      ? ['HEX']
      : format === 'rgb'
        ? ['R', 'G', 'B']
        : format === 'hsl'
          ? ['H', 'S', 'L']
          : ['H', 'S', 'V']
  const values =
    format === 'hex'
      ? [toHex(c).slice(1)]
      : format === 'rgb'
        ? rgb.map((n) => String(n))
        : format === 'hsl'
          ? [String(Math.round(hsl.h)), String(Math.round(hsl.s)), String(Math.round(hsl.l))]
          : [String(Math.round(c.h)), String(Math.round(c.s)), String(Math.round(c.v))]
  const [draft, setDraft] = useState<string[]>(values)
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setDraft(values)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [format, values.join('|')])

  const apply = (next: string[]) => {
    if (format === 'hex') {
      const parsed = fromHex(next[0] ?? '')
      if (!parsed) {
        onError('请输入 3、4、6 或 8 位 HEX 颜色')
        return
      }
      // 3 / 6 位不带 alpha → 保留原来的 alpha（与设计稿一致）
      const len = (next[0] ?? '').replace(/^#/, '').length
      onCommit({
        h: parsed.h,
        s: parsed.s,
        v: parsed.v,
        ...(len === 3 || len === 6 ? { a: c.a } : { a: parsed.a }),
      })
      return
    }
    const nums = next.map((t) => Number(t))
    if (next.some((t) => t.trim() === '') || nums.some((n) => !Number.isFinite(n))) {
      onError('请输入有效的数值')
      return
    }
    const cl = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n))
    if (format === 'rgb') {
      onCommit({
        ...rgbToHsv(cl(nums[0]!, 0, 255), cl(nums[1]!, 0, 255), cl(nums[2]!, 0, 255), c.a),
      })
    } else if (format === 'hsl') {
      const [r, g, b] = hslToRgb(cl(nums[0]!, 0, 360), cl(nums[1]!, 0, 100), cl(nums[2]!, 0, 100))
      onCommit({ ...rgbToHsv(r, g, b, c.a) })
    } else {
      onCommit({
        h: cl(nums[0]!, 0, 360),
        s: cl(nums[1]!, 0, 100),
        v: cl(nums[2]!, 0, 100),
        a: c.a,
      })
    }
  }

  return (
    <>
      <div className="channels">
        {labels.map((l, i) => (
          <label className="channel" key={l}>
            <input
              data-channel={i}
              type={format === 'hex' ? 'text' : 'number'}
              value={draft[i] ?? ''}
              aria-label={`${l}颜色值`}
              maxLength={format === 'hex' ? 12 : undefined}
              spellCheck={false}
              onFocus={() => {
                focused.current = true
              }}
              onChange={(e) => setDraft((d) => d.map((v, j) => (j === i ? e.target.value : v)))}
              onBlur={() => {
                focused.current = false
                apply(draft)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                if (e.key === 'Escape') {
                  setDraft(values)
                  onError('')
                  ;(e.target as HTMLInputElement).blur()
                }
              }}
            />
          </label>
        ))}
      </div>
    </>
  )
}

/* ── 两枚内联图标（设计稿用的是 symbol sprite；这里只用到这两个，不值得拉一套 sprite 进来）── */
function DbIconCopy() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="8" y="8" width="13" height="13" rx="2" />
      <path d="M16 8V3H3v13h5" />
    </svg>
  )
}
function DbIconPlus() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}
function DbIconCheck() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="m4 12.5 5.5 5.5L20 7" />
    </svg>
  )
}
function DbIconClose() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="m6 6 12 12M6 18 18 6" />
    </svg>
  )
}
function DbIconEyedropper() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="m15 4 5 5m-8-2 5 5M4 16l9-9 4 4-9 9H4Z M14 6l3-3a3 3 0 0 1 4 4l-3 3" />
    </svg>
  )
}
function DbIconTrash() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13" />
    </svg>
  )
}
