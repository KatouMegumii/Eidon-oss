import { useRef, useState } from 'react'
import { IconButton } from '../../components/controls/IconButton'
import { DbIcon } from './dbIcons'
import { ZOOM_MAX_PCT, ZOOM_MIN_PCT, clampZoomPct } from '../../lib/pageEditor/canvas'
import { FieldRow } from '../../components/controls/FieldRow'
import { NumberField } from '../../components/controls/NumberField'
import { Range } from '../../components/controls/Range'
import { AnchoredLayer } from '../../components/controls/AnchoredLayer'

/**
 * DashStatusBar — 画布底部那条 28px 状态栏。
 *
 * 左边三档状态：模式 / 选中情况 / 栅格口径；右边是缩放控件。
 *
 * **缩放控件 2026-10-10 改版**（用户："右下角的缩放做成图1这样的吧，点击那个 100%，
 * 向上展开图2这样的内容"）：从设计稿那套 `−` 下拉 `+` 适合宽度 改成
 * **`−` 滑块 `+` 百分比**，点百分比**向上**弹一层菜单（预设档 + 适应页面内容 + 自定义输入）。
 *
 * 三处与设计稿的有意偏离（别对着设计稿改回去）：
 * 1. 参考图那行叫「适应所选内容」，我们改成**「适应页面内容」**：它把**整页**（宽与高）
 *    装进视口 —— 不是"只按宽度"（用户 2026-10-10：「现在只有宽度完整展示」），
 *    也不是"按选中内容"（我们没有那个能力，不写做不到的词）。
 * 2. 参考图用的是系统单选圆点，本仓不许出现浏览器默认控件外观，所以选中态用
 *    `.menu-item` + 右侧对勾（同一条信息，本仓自己的长相）。
 * 3. 滑块自己画轨道与滑块头，并且**要把全局 `input` 那条边框/底色/聚焦圈全部打掉**
 *    （`tokens.css` 给所有 `input` 都上了边框，range 也吃到了 —— 用户："外面带了一个框，有点丑"）。
 * 4. 百分比右边那枚「适应页面内容」图标（2026-10-13 用户点名）：跟档位菜单里那一项
 *    **共用 `onZoom('fit')`**，不是第二份实现。
 */
export interface DashStatusBarProps {
  preview: boolean
  /** 缩放：数字 = 比例；'fit' = 适应页面内容（宽高都装下） */
  zoomMode: number | 'fit'
  /** 实际缩放（画布量完视口后回报） */
  scale: number
  onZoom: (mode: number | 'fit') => void
}

/** 菜单里的预设档（从大到小，照参考图的顺序）。 */
const ZOOM_PRESETS = [2, 1.5, 1.25, 1, 0.75, 0.5, 0.25]

/**
 * 滑块与自定义输入的上下限。
 *
 * 下限取 10% 而不是预设里最小的 25%：800×600 窗口下"适应页面内容"算出来约 20%，
 * 滑块得能如实停在那儿，否则滑块和旁边的百分比会互相打脸。
 */
// 缩放上下限与夹取口径统一放在 `lib/pageEditor/canvas.ts`（滚轮缩放也用同一份）

const pct = (v: number) => Math.round(v * 100)

export function DashStatusBar({ preview, zoomMode, scale, onZoom }: DashStatusBarProps) {
  const [open, setOpen] = useState(false)
  const [custom, setCustom] = useState('')
  const menuRef = useRef<HTMLSpanElement | null>(null)

  /** 当前实际比例（'fit' 时是画布量完视口回报的那个值）。 */
  const current = zoomMode === 'fit' ? scale : zoomMode

  const step = (dir: 1 | -1) => {
    const next =
      dir > 0
        ? [...ZOOM_PRESETS].reverse().find((s) => s > current + 0.001)
        : ZOOM_PRESETS.find((s) => s < current - 0.001)
    onZoom(next ?? current)
  }

  const toggle = () => {
    setOpen((v) => {
      // 每次打开都拿当前比例填自定义框，免得停在上次输入的数字上
      if (!v) setCustom(String(pct(current)))
      return !v
    })
  }

  const customValue =
    custom.trim() !== '' && Number.isFinite(Number(custom)) ? Number(custom) : null

  const pick = (mode: number | 'fit') => {
    onZoom(mode)
    setOpen(false)
  }

  return (
    <footer className="status">
      {/* 左半边**只留模式**（2026-10-13 用户："只要显示编辑模式/预览模式 只读就好了，
          别的不需要"）：组件数与吸附口径都不再显示。预览时说一次"只读"就够。 */}
      <span className="status-state">
        <i className={preview ? 'status-dot status-dot--preview' : 'status-dot status-dot--edit'} />
        {preview ? '预览模式' : '编辑模式'}
      </span>
      {preview && <span>只读</span>}
      <div className="spacer" />
      <div className="zoom-control">
        <IconButton
          unstyled
          hideTitle
          label="缩小"
          className="icon-button"
          data-tooltip="缩小"
          disabled={preview}
          onClick={() => step(-1)}
        >
          <DbIcon name="minus" />
        </IconButton>
        <Range
          className="zoom-slider"
          aria-label="画布缩放"
          min={ZOOM_MIN_PCT}
          max={ZOOM_MAX_PCT}
          step={1}
          value={Math.min(ZOOM_MAX_PCT, Math.max(ZOOM_MIN_PCT, pct(current)))}
          data-tooltip={`实际缩放 ${pct(scale)}%`}
          disabled={preview}
          onChange={(e) => onZoom(Number(e.target.value) / 100)}
        />
        <IconButton
          unstyled
          hideTitle
          label="放大"
          className="icon-button"
          data-tooltip="放大"
          disabled={preview}
          onClick={() => step(1)}
        >
          <DbIcon name="plus" />
        </IconButton>

        <span className="zoom-menu" ref={menuRef}>
          <button
            className="zoom-value"
            aria-label="缩放"
            aria-haspopup="menu"
            aria-expanded={open}
            disabled={preview}
            onClick={toggle}
          >
            {pct(current)}%
          </button>
          {/* 菜单**向上**开、贴右缘（状态栏在窗口最底下，往下开会掉出屏幕）。
              定位与点外部 / Esc 关闭走共享的 `AnchoredLayer`；挂到产品根（样式只认 `.dash .zoom-dropdown`，
              不靠 `.status` 祖先链），层级跟工具栏下拉同一档 `.bar-menu-layer`。 */}
          <AnchoredLayer
            anchorRef={menuRef}
            container="product"
            layerClassName="bar-menu-layer"
            open={open}
            onClose={() => setOpen(false)}
            className="dropdown zoom-dropdown"
            side="above"
            align="end"
            sideOffset={6}
            maxWidth={null}
            maxHeight={null}
            role="menu"
            ariaLabel="缩放为"
          >
            <div className="menu-title">缩放为</div>
            {ZOOM_PRESETS.map((v) => {
              const checked = zoomMode !== 'fit' && Math.abs(zoomMode - v) < 0.001
              return (
                <button
                  key={v}
                  className="menu-item"
                  role="menuitemradio"
                  aria-checked={checked}
                  onClick={() => pick(v)}
                >
                  {pct(v)}%{checked && <DbIcon name="check" />}
                </button>
              )
            })}
            <button
              className="menu-item"
              role="menuitemradio"
              aria-checked={zoomMode === 'fit'}
              onClick={() => pick('fit')}
            >
              适应页面内容
              {zoomMode === 'fit' && <DbIcon name="check" />}
            </button>
            <div className="menu-divider" />
            <FieldRow label="自定义">
              <span className="zoom-custom">
                <NumberField
                  variant="panel"
                  bare
                  allowEmpty
                  ariaLabel="自定义缩放"
                  min={ZOOM_MIN_PCT}
                  max={ZOOM_MAX_PCT}
                  value={customValue}
                  onValue={(v, commit) => {
                    setCustom(String(v))
                    if (commit) onZoom(clampZoomPct(v) / 100)
                  }}
                  onEmpty={() => setCustom(String(pct(current)))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      setOpen(false)
                    }
                  }}
                />
                <i>%</i>
              </span>
            </FieldRow>
          </AnchoredLayer>
        </span>

        {/* 一键「适应页面内容」：跟上面那个档位菜单**走同一条路**（`onZoom('fit')`），
            不是第二份实现；图标按语义取 `fit`（lucide Maximize，四角外扩）。
            用户 2026-10-13："右下角百分比旁边加一个 lucide expand icon，帮助一键恢复适应页面内容"。 */}
        <IconButton
          unstyled
          hideTitle
          label="适应页面内容"
          className="icon-button"
          data-tooltip="适应页面内容"
          disabled={preview}
          onClick={() => onZoom('fit')}
        >
          <DbIcon name="fit" />
        </IconButton>
      </div>
    </footer>
  )
}
