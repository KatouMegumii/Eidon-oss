import { useCallback, useRef, useState } from 'react'
import { IconButton } from '../../components/controls/IconButton'
import { Select } from '../../components/controls/Select'
import { DbIcon } from './dbIcons'
import { AnchoredLayer } from '../../components/controls/AnchoredLayer'
import { FieldRow } from '../../components/controls/FieldRow'
import { NumberField } from '../../components/controls/NumberField'
import { Switch } from '../../components/controls/Switch'
import { ColorPicker } from '../../components/controls/ColorPicker'
import type { ChartMark, DividerDir, NodeKind, PageSettings } from '../../lib/pageLayoutApi'
import { useCanvasViewPrefs } from '../../lib/pageEditor/canvasViewPrefs'
import { AddComponentMenu } from './AddComponentMenu'
import { GridStepField } from './GridStepField'

/** 网格步长的常用档（用户 2026-10-13 要的下拉里那排小片：8 / 16 / 24 / 32） */
const GRID_STEP_PRESETS = [8, 16, 24, 32]

/** 画布尺寸预设（下拉里那排"尺寸预设"）。 */
const SIZE_PRESETS = [
  { w: 1920, h: 1080 },
  { w: 1440, h: 900 },
  { w: 1280, h: 800 },
  { w: 1200, h: 900 },
  { w: 800, h: 600 },
]

/** 当前尺寸对上哪个预设，对不上就是 `custom`。 */
function presetKey(w: number, h: number): string {
  const hit = SIZE_PRESETS.find((p) => p.w === w && p.h === h)
  return hit ? `${hit.w}×${hit.h}` : 'custom'
}

type PageBackground = PageSettings['background']

/**
 * DashToolbar — 画布上方那条 46px 工具栏。
 *
 * **2026-10-10 第二次收口**：用户"不再需要单开一栏设置，这样操作上更方便" ——
 * 右栏那屏「画布设置」整个收掉，页面设置**全部搬到这条工具栏的右半边**（靠右、往左排）：
 *
 * ```
 * 撤销 重做 | 选择 平移 ………………………… 网格与视图 | 画布尺寸
 * ```
 *
 * 三类控件的长相按用户口径分：
 * - **开关类**（标尺 / 参考线 / 吸附 / 显示网格）**icon only**，开没开用**选中态**表示
 *   （跟"选择/平移"那两枚一样：`.icon-button.active`）；
 * - **值类**（网格步长 / 画布颜色 / 画布大小）显示当前值，点开是一层小浮层；
 * - 悬浮说明统一用 `data-tooltip`（**即时**显示，跟顶栏同一套；不要用原生 `title`，
 *   那个要等一秒）。
 *
 * **最左**是**「新增组件」**（用户 2026-10-13："组件在 bar 上面加个按钮新增"，同日又定
 * "新增放在最左，然后用浅蓝色底"）—— 左栏组件库整个收掉，左栏只留图层；
 * 它是这条栏上唯一的**主行动**，所以用 `--accent` 那一档：**浅蓝底 + 蓝字始终都在**，
 * 只有展开中多叠一圈蓝框。
 * 它右边是**工具**，顺序是 **模式选择（选择/平移）在左、撤销/重做在右**
 * （用户 2026-10-13："这两对交换下顺序，模式选择放在左，撤销重新做放在右"）。
 * **复制按钮已删**（用户 2026-10-13："top bar 的复制不要了"）—— 复制能力本身还在
 * （⌘D 与画布右键菜单），只是不再占工具栏一个入口（One Action, One Place）。
 * 「对齐 / 分布 / 统一尺寸 / 锁定」归右栏 inspector —— 一处一个入口。
 * 设计稿的 `.dropdown` / `.menu-item` 外观仍被这里的浮层与状态栏缩放档位菜单共用，别删。
 */
export interface DashToolbarProps {
  /** 项目 id：**项目色板按它分开**（用户 2026-10-14："改成每个项目一份"） */
  projectId: string
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  tool: 'select' | 'hand'
  onTool: (t: 'select' | 'hand') => void
  /**
   * 「新增」：往画布加一枚组件（用户 2026-10-13："组件在 bar 上面加个按钮新增"）。
   * 加组件**只有这一个入口**了 —— 左栏组件库整个收掉（左栏只留图层）。
   */
  onAdd: (kind: NodeKind, dir?: DividerDir, mark?: ChartMark) => void
  /** 复制：工具栏不再画那枚按钮（用户 2026-10-13），能力留给 ⌘D 与画布右键菜单。
   *  两个 prop 先留着（宿主仍传），免得右键菜单那条线接回来时又改一遍签名。 */
  hasSelection: boolean
  onDuplicate: () => void
  /** 页面设置（原来在右栏那屏，现在全在工具栏右半边）。版面还没读回来时不给 —— 那半边就不画。 */
  page?: PageSettings
  onPageSettings?: (patch: Partial<PageSettings>, commit: boolean) => void
}

export function DashToolbar({
  projectId,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  tool,
  onTool,
  onAdd,
  page,
  onPageSettings,
}: DashToolbarProps) {
  /** 小地图开关是**视图偏好**（localStorage），不是页面数据 —— 见 `canvasViewPrefs.ts` */
  const minimapOn = useCanvasViewPrefs((st) => st.minimap)
  const setMinimap = useCanvasViewPrefs((st) => st.setMinimap)
  /** 「锁定宽高比例」只是编辑时的便利，不落库 */
  const [aspectLock, setAspectLock] = useState(false)
  /**
   * 「同步调整边距」：锁上之后改任意一边，四条一起改（用户 2026-10-14：
   * "然后跟上面同样的位置，也加个锁 icon only 表示同步调整边距"）。
   * 跟宽高比例那把一样，只是编辑时的便利，**不落库**。
   */
  const [marginLock, setMarginLock] = useState(false)
  return (
    <div className="toolbar" aria-label="仪表盘编辑工具" style={{ position: 'relative' }}>
      {/* 加组件（用户 2026-10-13）：从**左栏组件库**搬到这里的一个下拉，挂在**最左**
          （"新增放在最左"），用 `--accent` 那一档突出（"用浅蓝色底"）——
          它是这条栏上唯一的**主行动**。面板跟「网格与视图 / 画布尺寸」同一套
          （`.dropdown` + `.tool-pop__panel`），在最左边所以从左缘往右展开（`align="start"`）。 */}
      <ToolMenu
        label="新增组件"
        text="新增组件"
        menuLabel="新增组件"
        icon="plus"
        align="start"
        accent
        variant="menu"
      >
        {/* 两级菜单（用户 2026-11-10）：一级只有「基础组件 / 分析图表」两行（正常行样式），
            悬停向右展开二级菜单放条目 —— 形状与落位见 `AddComponentMenu` / `MenuSubmenu`。 */}
        <AddComponentMenu onAdd={onAdd} />
      </ToolMenu>
      <i className="tool-sep" />

      {/* 模式选择在**左**、撤销/重做在**右**（用户 2026-10-13："这两对交换下顺序，
          模式选择放在左，撤销重新做放在右"）—— 先挑"用哪个工具"，再谈"退/进"。 */}
      <IconButton
        unstyled
        hideTitle
        label="选择工具"
        className={`icon-button${tool === 'select' ? ' active' : ''}`}
        data-tooltip="选择 / 框选 · V"
        aria-pressed={tool === 'select'}
        onClick={() => onTool('select')}
      >
        <DbIcon name="cursor" />
      </IconButton>
      <IconButton
        unstyled
        hideTitle
        label="平移工具"
        className={`icon-button${tool === 'hand' ? ' active' : ''}`}
        data-tooltip="平移 · H / 按住空格"
        aria-pressed={tool === 'hand'}
        onClick={() => onTool('hand')}
      >
        <DbIcon name="hand" />
      </IconButton>

      <i className="tool-sep" />

      <IconButton
        unstyled
        hideTitle
        label="撤销"
        className="icon-button"
        data-tooltip="撤销 · ⌘Z"
        disabled={!canUndo}
        onClick={onUndo}
      >
        <DbIcon name="undo" />
      </IconButton>
      <IconButton
        unstyled
        hideTitle
        label="重做"
        className="icon-button"
        data-tooltip="重做 · ⇧⌘Z"
        disabled={!canRedo}
        onClick={onRedo}
      >
        <DbIcon name="redo" />
      </IconButton>

      <div className="spacer" />

      {page && onPageSettings && (
        <>
          {/* ── 页面设置（靠右、往左排）─────────────────────────────────────────
              用户 2026-10-13："把图 2 这些整合成图 1 的一个下拉框" —— 原来散在工具栏上的
              标尺/参考线/吸附/显示网格/步长 收进 **网格与视图** 一个下拉；
              "画布的颜色和大小，也整合成一个下拉框" —— 收进 **画布尺寸** 一个下拉。
              栏上只做展示（当前尺寸 + 当前背景色）。 */}
          <ToolMenu label="网格与视图" text="网格与视图" menuLabel="网格与视图">
            <div className="menu-group">
              {/* 组 1：网格步长（用户 2026-11-10 改版：标签靠左、数字靠右，hover 展开二级侧边菜单，
                自定义就在菜单里就地把那一行变成输入框）。形状与落位逻辑见 `GridStepField`。 */}
              <GridStepField
                value={page.gridSize}
                presets={GRID_STEP_PRESETS}
                onChange={(v, commit) => onPageSettings({ gridSize: v }, commit)}
              />
              {/* 显示网格 / 吸附到网格 跟网格步长**同一组**（用户 2026-10-13：
                "这俩放到网格步长下面那个分组"） */}
              <FieldRow label="显示网格">
                <Switch
                  size="sm"
                  label="显示网格"
                  checked={page.gridVisible}
                  onChange={() => onPageSettings({ gridVisible: !page.gridVisible }, true)}
                />
              </FieldRow>
              <FieldRow label="吸附到网格">
                <Switch
                  size="sm"
                  label="吸附到网格"
                  checked={page.snap}
                  // 不显示网格就没有吸附可谈（设置入口里也会自动把它关掉，这里画成不可点）
                  disabled={!page.gridVisible}
                  onChange={() => onPageSettings({ snap: !page.snap }, true)}
                />
              </FieldRow>
              {/* 同组，不再分隔 */}
            </div>
            {/* 分割线：内容盒满宽 → 因为面板 padding:12px，所以正好**离两边各 12px** */}
            <i className="menu-divider" />
            <div className="menu-group">
              <FieldRow label="显示小地图">
                <Switch
                  size="sm"
                  label="显示小地图"
                  checked={minimapOn}
                  onChange={() => setMinimap(!minimapOn)}
                />
              </FieldRow>
              <FieldRow label="智能参考线">
                <Switch
                  size="sm"
                  label="智能参考线"
                  checked={page.guides}
                  onChange={() => onPageSettings({ guides: !page.guides }, true)}
                />
              </FieldRow>
              <FieldRow label="标尺">
                <Switch
                  size="sm"
                  label="标尺"
                  checked={page.rulers}
                  onChange={() => onPageSettings({ rulers: !page.rulers }, true)}
                />
              </FieldRow>
            </div>
          </ToolMenu>
          <i className="tool-sep" />
          {/* 画布尺寸：栏上只展示（当前尺寸 + 背景色），改都在下拉里 */}
          <ToolMenu
            label="画布尺寸"
            text={`${page.width} × ${page.height}`}
            menuLabel="画布尺寸"
            swatch={page.background}
            wide
          >
            <div className="menu-group">
              {/* 组 1：背景色（用户 2026-10-13："背景色放在前面，尺寸放在后面"） */}
              <FieldRow label="背景色">
                <ColorPicker
                  label="画布颜色"
                  value={page.background}
                  onChange={(v, commit) =>
                    onPageSettings({ background: v as PageBackground }, commit)
                  }
                  className="color-swatch-btn"
                  paletteKey={projectId}
                />
              </FieldRow>
            </div>
            <i className="menu-divider" />
            <div className="menu-group">
              {/* 组 2：尺寸 */}
              {/* 「锁定宽高比例」改成**标题同一行靠右**的 icon only（用户 2026-10-13） */}
              <div className="menu-field-head">
                <span className="menu-field-label">尺寸预设</span>
                {/* 「尺寸预设」不再单开一行（用户 2026-11-10："这个不用专门开一行了吧，直接在锁左侧做一个
                    按钮，用 inspection-panel，然后展开的下拉菜单不变"）：一枚 24 的图标触发器摆在锁左边，
                    浮层还是原来那套（菜单档 + 行尾勾）。 */}
                <Select
                  variant="menu"
                  showCheck
                  size="sm"
                  triggerIcon={<DbIcon name="inspection-panel" />}
                  /* 密度类复用画布那枚 `.icon-button`（30 见方、与旁边那把锁同档、hover 中性灰）——
                     不为它另写外观，也不把尺寸写死在这里（用户 2026-11-11："间隔、大小跟旁边那个锁的
                     按钮不协调"）。展开时点亮由 `Select` 原语的 `[aria-expanded]` 那条负责。 */
                  className="icon-button"
                  /* 它贴在面板右缘：浮层**往左展开**（右缘对齐触发器），否则会盖到隔壁产物栏
                     （用户 2026-11-11："点击位置往左展开吧"）。 */
                  popoverAlign="end"
                  /* 浮层与面板同宽（200）：夹在面板里会被顶回来，所以碰撞边界放到整个窗口。 */
                  popoverBoundary="viewport"
                  ariaLabel="尺寸预设"
                  title={`尺寸预设 · ${page.width} × ${page.height}`}
                  value={presetKey(page.width, page.height)}
                  options={[
                    { value: 'custom', label: '自定义' },
                    ...SIZE_PRESETS.map((p) => ({
                      value: `${p.w}×${p.h}`,
                      label: `${p.w} × ${p.h}`,
                    })),
                  ]}
                  onChange={(v) => {
                    const preset = SIZE_PRESETS.find((p) => `${p.w}×${p.h}` === v)
                    if (preset) onPageSettings({ width: preset.w, height: preset.h }, true)
                  }}
                />
                <IconButton
                  unstyled
                  hideTitle
                  label="锁定宽高比例"
                  className={`icon-button${aspectLock ? ' active' : ''}`}
                  data-tooltip={aspectLock ? '解除锁定宽高比例' : '锁定宽高比例'}
                  aria-pressed={aspectLock}
                  onClick={() => setAspectLock((v) => !v)}
                >
                  <DbIcon name={aspectLock ? 'lock' : 'unlock'} />
                </IconButton>
              </div>
              <div className="field-grid field-grid--inline">
                <NumberField
                  variant="panel"
                  value={page.width}
                  min={320}
                  max={8000}
                  label="宽"
                  ariaLabel="画布宽"
                  suffix="px"
                  onValue={(v, commit) => {
                    const h = aspectLock ? Math.round((v * page.height) / page.width) : page.height
                    onPageSettings({ width: v, height: h }, commit)
                  }}
                />
                <NumberField
                  variant="panel"
                  value={page.height}
                  min={320}
                  max={8000}
                  label="高"
                  ariaLabel="画布高"
                  suffix="px"
                  onValue={(v, commit) => {
                    const w = aspectLock ? Math.round((v * page.width) / page.height) : page.width
                    onPageSettings({ width: w, height: v }, commit)
                  }}
                />
              </div>

              {/* ── 组 3：边距设置（四边独立 + 同步锁）─────────────────────────
                用户 2026-10-14："然后这个预设下面再加一组，边距设置，四边边距都可单独设置，
                然后跟上面同样的位置，也加个锁 icon only 表示同步调整边距"。
                锁与「尺寸预设」那把**同一位置**（标题行靠右）与**同一档选中态**（蓝底蓝字）。 */}
              <div className="menu-field-head">
                <span className="menu-field-label">边距设置</span>
                <IconButton
                  unstyled
                  hideTitle
                  label="同步调整边距"
                  className={`icon-button${marginLock ? ' active' : ''}`}
                  data-tooltip={marginLock ? '解除同步边距' : '同步调整边距'}
                  aria-pressed={marginLock}
                  onClick={() => setMarginLock((v) => !v)}
                >
                  <DbIcon name={marginLock ? 'lock' : 'unlock'} />
                </IconButton>
              </div>
              <div className="field-grid field-grid--inline">
                {(
                  [
                    ['上', 'marginTop'],
                    ['右', 'marginRight'],
                    ['下', 'marginBottom'],
                    ['左', 'marginLeft'],
                  ] as const
                ).map(([text, key]) => (
                  <NumberField
                    variant="panel"
                    key={key}
                    value={page[key]}
                    min={0}
                    max={240}
                    label={text}
                    ariaLabel={`${text}边距`}
                    suffix="px"
                    onValue={(v, commit) => {
                      // 锁着 = 四边一起改（用户："加个锁 icon only 表示同步调整边距"）
                      if (marginLock) {
                        onPageSettings(
                          { marginTop: v, marginRight: v, marginBottom: v, marginLeft: v },
                          commit,
                        )
                        return
                      }
                      onPageSettings({ [key]: v }, commit)
                    }}
                  />
                ))}
              </div>
            </div>
          </ToolMenu>
        </>
      )}
    </div>
  )
}

/**
 * 工具栏上的**下拉菜单**：触发器带着当前值（可带一枚只做展示的色块），点开一层设计稿的
 * `.dropdown` 面板。用户 2026-10-13："整合成一个下拉框……栏上只做展示"。
 *
 * 面板走共享的 `AnchoredLayer`（Base UI）：定位、点外面 / Esc 关闭都在那儿。
 * 它挂到**产品根**（`container="product"`）—— 样式只认 `.dash .dropdown.tool-pop__panel`，不靠
 * `.toolbar` 祖先链；层级由 `.bar-menu-layer` 给（不再被工具栏的层叠上下文关住）。
 * 面板里的取色盘 / `Select` 是 React 子孙，点它们不算点外面。
 */
function ToolMenu({
  label,
  text,
  menuLabel,
  swatch,
  wide,
  icon,
  align = 'end',
  accent,
  variant = 'form',
  children,
}: {
  label: string
  text: string
  menuLabel: string
  /** 只做展示的色块（画布背景色） */
  swatch?: string
  wide?: boolean
  /** 触发器上的前导图标（「新增」那枚 +） */
  icon?: string
  /** 面板从哪一缘展开：`end` = 右缘对齐触发器；`start` = 左缘（挂在工具栏最左的「新增」用）。 */
  align?: 'start' | 'end'
  /** 主行动那一档：浅蓝底 + 蓝字始终都在，展开中多叠一圈蓝框（只有「新增组件」用）。 */
  accent?: boolean
  /**
   * 面板是**纯菜单**还是**表单**（默认表单）。两者共用同一个框（四边 `--sp-1` + 浮起底 +
   * 发丝线 + `--r-md` + `--shadow-md`，200 起宽），差别在行：
   * - `menu`：「新增组件」—— 只有行与小标题，行 / 小标题 / 分隔线逐条跟侧栏下拉菜单同一档（用户 2026-11-10）。
   * - `form`：「网格与视图 / 画布尺寸」—— 里面是控件，控件再各吃 8（落在 12），行距按菜单那 8 的呼吸。
   * 两个变体都**不画大标题**（名字由触发器 + aria-label 表达，用户 2026-11-10）。
   */
  variant?: 'menu' | 'form'
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSpanElement | null>(null)
  const close = useCallback(() => setOpen(false), [])
  return (
    <span className="tool-pop" ref={ref}>
      <button
        type="button"
        className={`tool-menu__btn${accent ? ' tool-menu__btn--accent' : ''}${
          open ? ' tool-menu__btn--open' : ''
        }`}
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {swatch !== undefined && <Swatch value={swatch} />}
        {icon && <DbIcon name={icon} />}
        <span className="tool-menu__text">{text}</span>
        <DbIcon name="chevron" />
      </button>
      <AnchoredLayer
        anchorRef={ref}
        container="product"
        layerClassName="bar-menu-layer"
        open={open}
        onClose={close}
        className={`dropdown tool-pop__panel${wide ? ' tool-pop__panel--wide' : ''}${
          variant === 'menu' ? ' tool-pop__panel--menu' : ''
        }`}
        align={align}
        sideOffset={6}
        // 面板自己不滚动：不压宽高上限（压了内容会溢出边框）
        maxWidth={null}
        maxHeight={null}
        role="dialog"
        ariaLabel={menuLabel}
      >
        {/* 面板**不画大标题**：三个工具栏下拉都不画（用户 2026-11-10"首先把新增组件的大主标题删掉"
            / "然后这个也一样，主标题不要了"）—— 名字由触发器与 `aria-label` 表达，少写一遍。 */}

        {children}
      </AnchoredLayer>
    </span>
  )
}

/** 只做展示的背景色块（透明画成棋盘格）。 */
function Swatch({ value }: { value: string }) {
  return (
    <i
      className={`tool-menu__swatch${value === 'transparent' ? ' is-transparent' : ''}`}
      style={
        value === 'transparent' ? undefined : { background: value === 'white' ? '#fff' : value }
      }
      aria-hidden="true"
    />
  )
}
