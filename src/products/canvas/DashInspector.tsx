import { useState } from 'react'
import { Button } from '../../components/controls/Button'
import { Select } from '../../components/controls/Select'
import { IconButton } from '../../components/controls/IconButton'
import type { AnalysisProps } from '../../lib/pageLayoutApi'
import { ChartDataPanel } from './ChartDataPanel'
import { ChartTypePanel } from './ChartTypePanel'
import { ChartStylePanel } from './ChartStylePanel'
import { DbIcon } from './dbIcons'
import { GroupLayers } from './GroupLayers'
import { SelectionList } from './SelectionList'
import { ColorPicker } from '../../components/controls/ColorPicker'
import { FieldRow } from '../../components/controls/FieldRow'
import { Tabs } from '../../components/controls/Tabs'
import { NumberField } from '../../components/controls/NumberField'
import { CollapsibleSection } from '../../components/controls/CollapsibleSection'
import type { AlignAction } from '../../lib/pageEditor/canvas'
import { nodeIcon, nodeLabel } from '../../lib/pageEditor/nodes'
import type { CanvasPage, PageNode, PageSettings } from '../../lib/pageLayoutApi'

/**
 * DashInspector — 画布右栏（设计稿 1:1）：**跟着选中走**的三态。
 *
 * - 没选中 → 「未选中组件」空态（画布设置全部在工具栏上）
 * - 选中一枚 → 标题行 = 组件图标 + 组件名 + 右侧**三枚 icon-only 动作**（锁定 / 可见 / 移除，
 *   移除要二次确认）。**类型那枚文字标签删掉了**（用户 2026-10-13："文字表述的组件类型，
 *   不再需要了"）—— 名字与图标已经说清是什么；图标走 `nodeIcon`（文本 `type`、
 *   图片 `image`、纵向/横向分割线 `separator-vertical` / `separator-horizontal`）。
 *   下面分**上下两块**（用户 2026-10-13）：
 *   **上块**（`.inspector-content`，靠上、从上往下、自己滚）= 组件自己的设置：
 *   数据 · 样式 · 交互 三 tab 与内容；
 *   **下块**（`.inspector-bottom`，钉在右栏**下缘**）= **两个大类**，展开时**向上长**：
 *   ① 位置与尺寸 —— 主标题行 + 「位置 / 尺寸」两行（二级标题与输入框同行）；
 *   ② 对齐参考 —— 主标题行右侧就是「所选组件」select，下面「水平 / 垂直 / 分散 / 统一尺寸」四行
 *      （二级标题 + icon-only 按钮，各占一行）。两者**默认都收起**。
 *   主标题与二级标题各只有一处样式定义（`.group-title` / `.group-subtitle`），主标题那份与
 *   「画布尺寸」下拉面板标题共用。
 *   （用户 2026-10-13："从上往下，依次排开位置与尺寸、对齐参考、其他组件具体的设置" →
 *    同一天又改成"位置与尺寸、对齐参考**靠下往上**、具体的设置靠上从上往下"；
 *    上一轮"整栏一起滚"的排法随之作废。）
 * - 选中多枚 → 多选摘要（上块）+ 对齐那一组（下块，per-node 的位置 / 尺寸不出）
 *
 * **两个大类可以收起来**（用户 2026-10-13："这俩我希望可以收起来，类似于数据集预览的侧边栏"、
 * "这俩设置默认收起"）：开合走**共用折叠原语** `CollapsibleSection`（出处 = 数据洞察的 `DwBlock`，
 * 同一份实现），折叠状态由**本组件**用 `useState` 持有 —— 跟数据洞察面板一样放在面板组件里，
 * 于是切组件 / 重渲染都不重置（不落 localStorage：这不是页面数据）。
 *
 * **对齐 / 分布 / 统一尺寸 / 锁定 的唯一入口就是这里**（2026-10-10 收口）：工具栏那份是重复的，
 * 已删（工具栏只留工具与视图开关）。
 */
export interface DashInspectorProps {
  /** 项目 id：**项目色板按它分开**（用户 2026-10-14："改成每个项目一份"） */
  projectId: string
  page: CanvasPage
  node: PageNode | null
  /**
   * 选中集正好是**某一个组合**的全部成员时，这里是那枚组合节点（否则 `null`）。
   * 用户 2026-10-13："如果是组合了，右侧这里就不该显示多选组件，而是组合的设置了吧？"
   * —— 组合的成员多于一枚，但它对用户来说**是一件事**，右栏该按"组合"来显示。
   */
  group?: PageNode | null
  /** 整页节点：组合面板里要按 `group_id` 画出这棵子树（见 `GroupLayers`）。 */
  nodes: PageNode[]
  selection: string[]
  /** 组合面板里点一行 = 选中它（与「图层」页签同一个手势）。 */
  onSelectNodes: (ids: string[]) => void
  onToggleLock: (id: string) => void
  onToggleHidden: (id: string) => void
  /** 组合的展开集与「图层」页签**共用**（收起的那些）。 */
  collapsedLayers: ReadonlySet<string>
  onCollapsedLayersChange: (next: Set<string>) => void
  /** 组合面板里拖行排序（与「图层」页签同一个 `moveLayerBlock`）。 */
  onReorderLayer: (id: string, to: number) => void
  /** 组合（用户 2026-11-10：多选时标题行右上角那枚 `grid-2x2`）。 */
  onGroup: () => void
  /** 解除组合（用户 2026-11-10：标题行右上角那枚 `grid-2x2-x`）。 */
  onUngroup: () => void
  tab: 'data' | 'style' | 'interaction'
  onTab: (t: 'data' | 'style' | 'interaction') => void
  alignTarget: 'selection' | 'canvas'
  onAlignTarget: (v: 'selection' | 'canvas') => void
  onAlign: (action: AlignAction) => void
  onDistribute: (axis: 'h' | 'v') => void
  onEqualSize: (axis: 'w' | 'h') => void
  onPageSettings: (patch: Partial<PageSettings>, commit: boolean) => void
  onNodeProps: (patch: Record<string, unknown>, commit: boolean) => void
  /**
   * 节点的**填充**（迁移 041）：一条 CSS 背景值。它是**节点这一层**的字段（不在 props 里），
   * 所以单独一条回调。用户 2026-10-14 选了 B："组件也加'填充'概念（渐变全覆盖）"。
   */
  onNodeFill: (fill: string, commit: boolean) => void
  onNodeBox: (box: { x: number; y: number; w: number; h: number }, commit: boolean) => void
  /** 移除（二次确认由 PageEditorPage 持有） */
  onRemove: () => void
  /** 点标题行上的名字 → 宿主弹改名弹窗（用户："改名改成弹出一个弹窗……然后确认"） */
  onRename: () => void
  onImportImage: () => void
}

/** 对齐按钮**按轴分两组**（用户 2026-10-13："对齐这里分组展示，分成水平…垂直…"）。
 *  可访问名与点击行为都沿用原来的 —— 只是换了分组与排列。 */
const ALIGN_GROUPS: { title: string; buttons: [AlignAction, string, string][] }[] = [
  {
    title: '水平',
    buttons: [
      ['left', 'align-left', '左对齐'],
      ['center', 'align-center', '水平居中'],
      ['right', 'align-right', '右对齐'],
    ],
  },
  {
    title: '垂直',
    buttons: [
      ['top', 'align-top', '顶对齐'],
      ['middle', 'align-middle', '垂直居中'],
      ['bottom', 'align-bottom', '底对齐'],
    ],
  },
]

/** 沿轴等距（用户说的"分散"）：横向 = 水平等距、纵向 = 垂直等距。 */
const DISTRIBUTE_BUTTONS: { axis: 'h' | 'v'; icon: string; label: string }[] = [
  { axis: 'h', icon: 'distribute-h', label: '水平等距' },
  { axis: 'v', icon: 'distribute-v', label: '垂直等距' },
]

/** 统一尺寸（同宽 / 同高）：跟对齐/分散是两回事，自己一组。 */
const EQUAL_SIZE_BUTTONS: { axis: 'w' | 'h'; icon: string; label: string }[] = [
  { axis: 'w', icon: 'equal-w', label: '同宽' },
  { axis: 'h', icon: 'equal-h', label: '同高' },
]

/** 两个可折叠大类的键（折叠状态由 `DashInspector` 持有，跟数据洞察面板同一套口径）。 */
type SectionKey = 'geometry' | 'align'

/**
 * 标题行上的名字：**点一下就变成输入框**（用户 2026-10-13："可以点击我框起来的这个位置改名"）。
 * Enter / 失焦提交，Esc 放弃。默认长相就是原来那个 `<strong>`（同一个字号字重），
 * 所以不点它的时候看不出多了个控件。
 */
/**
 * 标题行上的名字：**纯文本**（`<strong>` 那个长相）。
 *
 * 改名的**唯一入口是右边那枚 `square-pen` 功能键**（用户 2026-10-13："点击标题进重命名这个，
 * 你没删掉，两个入口重复了，保留功能键那个就好"）—— 一个动作一处入口。
 */
function NodeNameField({ value }: { value: string }) {
  return <strong className="inspector-name">{value}</strong>
}

export function DashInspector(props: DashInspectorProps) {
  const { node, selection, tab, onTab } = props
  const multi = selection.length > 1
  /**
   * 组合视图：选中的**就是那一枚组合节点**（画布上点成员第一下选中的就是它）。
   * 组合的成员再多，对用户来说也是"一件事"，右栏按组合显示而不是"多选组件"
   * （用户 2026-10-13："如果是组合了，右侧这里就不该显示多选组件，而是组合的设置了吧？"）。
   *
   * ⚠️ 必须**同时**要求"只选中了它"：`node` 只是 `selection[0]`，而"组合 + 别的组件"是多选 ——
   * 只看 `node.kind` 会把这种多选也画成组合面板（用户 2026-11-10："包含组合的多选，也应该是多选啊，
   * 怎么这个时候没有展示多选的？"）。
   */
  const inGroup = !multi && node?.kind === 'group'
  /** 两个大类的开合（**默认都收起**）。放在**面板组件**里而不是各分区里：
   *  切组件 / 单选⇄多选 / 重渲染都保持用户开合的那一档（跟数据洞察面板一样）。
   *
   *  2026-10-13 用户先说"这俩设置默认收起"、同日又改口"改成默认展开这俩吧"，于是收了一版展开；
   *  2026-11-19 用户看着实际界面又要求收起 —— 恢复成**默认收起**。
   *  理由是它俩是"偶尔调一次"的块（位置尺寸、对齐），而上面那张图的数据 / 样式才是常用面；
   *  默认展开会把它们挤到页面下半屏，进右栏还得先滚。 */
  const [openSec, setOpenSec] = useState<Record<SectionKey, boolean>>({
    geometry: false,
    align: false,
  })
  const toggleSec = (k: SectionKey) => setOpenSec((o) => ({ ...o, [k]: !o[k] }))

  return (
    <aside
      className="right"
      /* 两个大类都收起时底边距 16px（跟分区之间的节奏一致），否则 18px；未选中时没有下块，不打标记。 */
      data-all-collapsed={node && !openSec.geometry && !openSec.align ? 'true' : undefined}
    >
      {/* 未选中时**不渲染标题行** —— 那句"未选中组件"由下面的空态块承担（一个意思只说一次） */}
      {node && (
        <div className="inspector-head">
          {inGroup ? (
            <>
              <DbIcon name="layers-2" />
              <NodeNameField value={nodeLabel(node)} />
            </>
          ) : multi ? (
            <>
              <DbIcon name="layers" />
              {/* 标题行说的就是"几枚已选中"（用户 2026-11-10："n 个组件已选中改到……标题那里"）——
                  正文那块改成下面那份具体的清单，同一个意思只说一次。 */}
              <strong>{selection.length} 个组件已选中</strong>
            </>
          ) : (
            <>
              <DbIcon name={nodeIcon(node)} />
              {/* 名字**点着就能改**（用户 2026-10-13："可以点击…改名"）：点一下变成输入框，
                  Enter / 失焦提交，Esc 放弃。改的是节点那一格 `name`，走同一条 commitEdit。 */}
              <NodeNameField value={nodeLabel(node)} />
            </>
          )}
          {/* 三枚 icon-only 动作（用户 2026-10-13："锁定、可见、删除……做成 icon only 放在我这里"）。
              锁定 / 可见是**开关**：选中态换图标 + 点亮（浅蓝底 + 蓝）；提示语与 aria-label 说的是
              "再点一下会发生的事"（锁定 → 解锁）。移除是危险档（红），二次确认由宿主持有。 */}
          {/* 标题行只剩两枚（用户 2026-10-13："设置里的功能三键就去掉对应功能"——
              锁定 / 可视搬到了图层行，这里不再重复）：**改名**（`square-pen`，放在删除左侧）
              + 删除。 */}
          <div className="inspector-head__actions">
            {/* 多选：右上角那枚 `grid-2x2` = **组合**（用户 2026-11-10："那个 3 也不要了，
                改成 grid-2x2，用来组合"）。原来这里是一枚写着选中数的 tag，数量由正文那句
                「N 个组件已选中」说，标题行不再重复。 */}
            {multi && (
              <IconButton
                unstyled
                hideTitle
                label="组合"
                className="icon-button"
                data-tooltip="组合"
                onClick={props.onGroup}
              >
                <DbIcon name="grid-2x2" />
              </IconButton>
            )}
            {/* 组合：右上角那枚 `grid-2x2-x` = **解除组合**（用户 2026-11-10：原来这里是那枚
                写着「3」的 tag，现在换成这个动作）。动作语义与右键菜单 / 快捷键的 ungoup 同一条。 */}
            {inGroup && (
              <IconButton
                unstyled
                hideTitle
                label="解除组合"
                className="icon-button"
                data-tooltip="解除组合"
                onClick={props.onUngroup}
              >
                <DbIcon name="grid-2x2-x" />
              </IconButton>
            )}
            <IconButton
              unstyled
              hideTitle
              label="重命名"
              className="icon-button"
              data-tooltip="重命名"
              onClick={props.onRename}
            >
              <DbIcon name="square-pen" />
            </IconButton>
            <IconButton
              unstyled
              hideTitle
              label="移除组件"
              className="icon-button icon-button--danger"
              data-tooltip="移除"
              onClick={props.onRemove}
            >
              <DbIcon name="trash" />
            </IconButton>
          </div>
        </div>
      )}

      {/* 上：**组件自己的设置**（三个 tab + 内容）—— 靠上、从上往下、在这块里滚。 */}
      <div className="inspector-content">
        {!node ? (
          // 画布设置已经**全部搬进工具栏**，未选中时这里没有可配的东西。空态 = 图标 + 一句
          // "未选中组件"，落在**上 1/3**（用户 2026-10-10："就是在上 1/3 位置显示 icon + 未选中组件，
          // 不要那个文字提示了"）。
          <div className="inspector-empty">
            <DbIcon name="layers" />
            <strong>未选中组件</strong>
          </div>
        ) : inGroup ? (
          // 组合：**把「图层」那一坨搬进来**，但只画这个组合的子树（含组合套组合的层级）——
          // 用户 2026-11-10："下面也不要草草显示组合了，显示每个组件，直接把图层那一坨搬过来，
          // 但是只显示组合里的内容和层级"。行是同一份 `LayerTree`，不另写一套。
          <div className="property-section inspector-list-section">
            <GroupLayers
              group={node}
              nodes={props.nodes}
              selection={selection}
              onSelect={props.onSelectNodes}
              onToggleLock={props.onToggleLock}
              onToggleHidden={props.onToggleHidden}
              collapsed={props.collapsedLayers}
              onCollapsedChange={props.onCollapsedLayersChange}
              onReorder={props.onReorderLayer}
            />
          </div>
        ) : multi ? (
          // 多选：主体 = **被选中那几枚的清单**（行还是 `LayerTree` 那一份，与「图层」页签同一套；
          // 用户 2026-11-10："现在 n 个组件已选中改成具体的 list"）。位置与尺寸是 per-node 的，
          // 多选不出；对齐那一组跟单选一样钉在下缘。
          <div className="property-section inspector-list-section">
            <SelectionList nodes={props.nodes} selection={selection} />
          </div>
        ) : (
          <>
            <Tabs
              className="inspector-tabs"
              ariaLabel="右栏分栏"
              value={tab}
              onChange={onTab}
              items={[
                { id: 'data', label: '数据' },
                { id: 'style', label: '样式' },
                { id: 'interaction', label: '交互' },
              ]}
            />
            <NodeContent {...props} node={node} tab={tab} />
          </>
        )}
      </div>

      {/* 下：两个大类（位置与尺寸 / 对齐参考）钉在右栏**下缘**、展开时**向上长**
          （用户 2026-10-13："把位置和尺寸，和对齐参考，靠下往上展示吧，注意折叠的效果；
          然后具体的设置靠上从上往下展示"）。它们**不在**上面那个滚动区里 ——
          所以展开只把上面的区域压缩，tab 的起点不动、也不会被顶走。 */}
      {node && (
        <div className="inspector-bottom">
          <GeometryPanel {...props} node={node} open={openSec} onToggleSection={toggleSec} />
        </div>
      )}
    </aside>
  )
}

function NodeContent({
  node,
  tab,
  projectId,
  onNodeProps,
  onNodeFill,
  onImportImage,
}: DashInspectorProps & { node: PageNode }) {
  const props = node.props as unknown as Record<string, string | number>
  const patch = (k: string, v: string | number, commit = false) => onNodeProps({ [k]: v }, commit)

  if (tab === 'data') {
    if (node.kind === 'analysis') {
      // 图表自己那一套（绑数据集 + 通道）整块交给它，别在 NodeContent 里长成第二个分支。
      return (
        <ChartDataPanel
          spec={node.props as unknown as AnalysisProps}
          onPatch={(patch, commit) =>
            onNodeProps(patch as Record<string, unknown>, commit ?? false)
          }
        />
      )
    }
    return (
      <div className="property-section">
        {node.kind === 'text' && (
          <>
            <div className="property-title">文本内容</div>
            <textarea
              className="field-textarea"
              aria-label="文本内容"
              value={String(props['text'] ?? '')}
              onChange={(e) => patch('text', e.target.value)}
              onBlur={() => onNodeProps({}, true)}
            />
          </>
        )}
        {node.kind === 'image' && (
          <>
            <div className="property-title">图片来源</div>
            <div className="field-chip">
              <DbIcon name="image" />
              <span>{String(props['src'] ?? '') || '还没选图片'}</span>
              <span className="spacer" />
              <Button unstyled className="button" onClick={onImportImage}>
                {props['src'] ? '更换' : '选择图片…'}
              </Button>
            </div>
            <div className="hint-text">图片拷进项目 assets/，库里只记相对路径。</div>
          </>
        )}
        {node.kind === 'divider' && (
          <>
            <div className="property-title">分隔线</div>
            <div className="field-chip">
              <DbIcon name={nodeIcon(node)} />
              <span>一条线，位置尺寸在下面调</span>
            </div>
          </>
        )}
      </div>
    )
  }

  if (tab === 'interaction') {
    return (
      <div className="property-section">
        <div className="property-title">点击行为</div>
        <div className="form-group">
          <Select
            variant="panel"
            ariaLabel="点击行为"
            value="none"
            options={[{ value: 'none', label: '无操作' }]}
            disabled
            onChange={() => {}}
          />
        </div>
        <div className="note-box">
          文本、图片、分隔线不支持点击动作；图表与表格的联动筛选随数据组件一起接。
        </div>
      </div>
    )
  }

  return (
    <div className="property-section">
      {/* 图表的「图表类型」（原「画法」，用户 2026-11-19）：它是"这一枚组件怎么画"，
          所以挂在样式页签，不再占数据页签第一块。 */}
      {node.kind === 'analysis' ? (
        <>
          <ChartTypePanel
            spec={node.props as unknown as AnalysisProps}
            onPatch={(patch, commit) =>
              onNodeProps(patch as Record<string, unknown>, commit ?? false)
            }
          />
          <ChartStylePanel
            spec={node.props as unknown as AnalysisProps}
            onPatch={(patch, commit) =>
              onNodeProps(patch as Record<string, unknown>, commit ?? false)
            }
          />
        </>
      ) : (
        <div className="property-title">样式</div>
      )}
      {node.kind === 'text' && (
        <>
          <FieldRow label="字号">
            <NumberField
              variant="panel"
              bare
              value={Number(props['size'] ?? 16)}
              min={8}
              max={200}
              live
              label="字号"
              ariaLabel="字号"
              onValue={(v, commit) => onNodeProps({ size: v }, commit)}
            />
          </FieldRow>
          <FieldRow label="粗细" style={{ marginTop: 13 }}>
            <Tabs
              kind="segmented"
              className="segment"
              value={Number(props['weight'] ?? 400)}
              ariaLabel="字重"
              items={[
                { id: 400, label: '常规' },
                { id: 500, label: '中' },
                { id: 600, label: '半粗' },
                { id: 700, label: '粗' },
              ]}
              onChange={(v) => patch('weight', v, true)}
            />
          </FieldRow>
          <FieldRow label="对齐">
            <Tabs
              kind="segmented"
              className="segment"
              value={String(props['align'] ?? 'left')}
              ariaLabel="文本对齐"
              items={[
                { id: 'left', label: '左' },
                { id: 'center', label: '中' },
                { id: 'right', label: '右' },
              ]}
              onChange={(v) => patch('align', v, true)}
            />
          </FieldRow>
          <FieldRow label="填充">
            {/* 节点的填充：点色块弹出**同一个**调色盘（纯色 / 线性 / 径向渐变都在这儿） */}
            <ColorPicker
              label="填充"
              value={node.fill ?? 'transparent'}
              onChange={(v, commit) => onNodeFill(v, commit)}
              className="color-swatch-btn"
              paletteKey={projectId}
            />
          </FieldRow>
          <FieldRow label="颜色">
            {/* 用**共享取色盘**（用户 2026-10-14："能不能统一帮我写一套颜色控件？……
                复刻一下 Figma"）：原来这里是原生 `<input type="color">` ——
                点开弹的是**操作系统**的取色对话框，跟工作台其它地方那套取色盘不是一个东西，
                也没有不透明度、没有历史色。全仓取色现在只有 `controls/ColorPicker` 这一套。 */}
            <ColorPicker
              label="文字颜色"
              value={String(props['color'] ?? '#000000')}
              onChange={(v, commit) => patch('color', v, commit)}
              className="color-swatch-btn"
              paletteKey={projectId}
            />
          </FieldRow>
        </>
      )}
      {node.kind === 'image' && (
        <>
          <FieldRow label="适应">
            <Tabs
              kind="segmented"
              className="segment"
              value={String(props['fit'] ?? 'fill')}
              ariaLabel="适应方式"
              items={[
                { id: 'fill', label: '填满' },
                { id: 'contain', label: '完整' },
              ]}
              onChange={(v) => patch('fit', v, true)}
            />
          </FieldRow>
          <FieldRow label="圆角">
            <NumberField
              variant="panel"
              bare
              value={Number(props['radius'] ?? 0)}
              min={0}
              max={200}
              live
              label="圆角"
              ariaLabel="图片圆角"
              onValue={(v, commit) => onNodeProps({ radius: v }, commit)}
            />
          </FieldRow>
        </>
      )}
      {node.kind === 'divider' && (
        <>
          <FieldRow label="方向">
            <Tabs
              kind="segmented"
              className="segment"
              value={String(props['dir'] ?? 'h')}
              ariaLabel="方向"
              items={[
                { id: 'h', label: '横' },
                { id: 'v', label: '竖' },
              ]}
              onChange={(v) => patch('dir', v, true)}
            />
          </FieldRow>
          <div className="field-grid">
            <NumberField
              variant="panel"
              value={Number(props['thickness'] ?? 1)}
              min={1}
              max={24}
              live
              label="粗细"
              ariaLabel="粗细"
              onValue={(v, commit) => onNodeProps({ thickness: v }, commit)}
            />
          </div>
          <FieldRow label="颜色">
            <ColorPicker
              label="分割线颜色"
              value={String(props['color'] ?? '#e5e5e7')}
              onChange={(v, commit) => patch('color', v, commit)}
              className="color-swatch-btn"
              paletteKey={projectId}
            />
          </FieldRow>
        </>
      )}
    </div>
  )
}

function GeometryPanel({
  page,
  node,
  selection,
  alignTarget,
  onAlignTarget,
  onAlign,
  onDistribute,
  onEqualSize,
  onNodeBox,
  open,
  onToggleSection,
}: DashInspectorProps & {
  node: PageNode
  open: Record<SectionKey, boolean>
  onToggleSection: (k: SectionKey) => void
}) {
  const multi = selection.length > 1
  /**
   * 「尺寸」那一行的**锁定比例**（用户 2026-10-14："尺寸后面加一个锁的 icon，用来锁定比例调整尺寸"）。
   * 跟工具栏「画布尺寸」那枚同一口径：只是编辑时的便利，**不落库**。
   * 放在 `GeometryPanel` 里而不是 `DashInspector`：渲染那两行的是这个组件。
   */
  const [aspectLock, setAspectLock] = useState(false)

  return (
    <>
      {/* 类 1「位置与尺寸」（用户 2026-10-13："两个大类"）：主标题走共用的 `.group-title`；
          位置 / 尺寸两行的标签走二级标题 `.group-subtitle`，**标签与控件同一行**。
          开合走共用原语（chevron + aria-expanded），收起时两行不挂载、标题留在原处。
          **组合不出这一节**：它的矩形是"后代的并集"算出来的，直接改 X/Y/W/H 会被下一次
          归一化覆盖 —— 与其给一个骗人的输入框，不如不出（要挪整组就在画布上拖 / 用方向键）。 */}
      {!multi && node.kind !== 'group' && (
        <CollapsibleSection
          className="property-section"
          headClassName="group-head"
          bodyClassName="group-body"
          title={<span className="group-title">位置与尺寸</span>}
          chevronClassName="icon"
          open={open.geometry}
          onToggle={() => onToggleSection('geometry')}
        >
          {/* `--tight`：标签列 68 → 40px，两行输入框整体**往左 28px**
              （用户 2026-10-14："这个设置这里两排输入框往左移动 28px"），
              腾出来的右侧正好放「尺寸」那行的锁定比例。 */}
          <FieldRow label="位置" labelClassName="group-subtitle" className="field-row-label--tight">
            <div className="field-grid">
              <NumberField
                variant="panel"
                value={Math.round(node.x)}
                min={0}
                max={page.width}
                live
                label="X"
                ariaLabel="X"
                onValue={(v, commit) => onNodeBox({ ...node, x: v }, commit)}
              />
              <NumberField
                variant="panel"
                value={Math.round(node.y)}
                min={0}
                max={page.height}
                live
                label="Y"
                ariaLabel="Y"
                onValue={(v, commit) => onNodeBox({ ...node, y: v }, commit)}
              />
            </div>
            {/* 右侧给「尺寸」那枚锁**预留同宽的一列**（用户 2026-10-14："两个输入框长度、
                位置对齐吧"）：只在尺寸行放锁的话，那一行的 W/H 会比上面的 X/Y 窄 28px，
                两排框就对不齐了。留一个同宽的占位，两行的 `.field-grid` 宽度就一致。 */}
            <span className="size-lock-spacer" aria-hidden />
          </FieldRow>
          <FieldRow label="尺寸" labelClassName="group-subtitle" className="field-row-label--tight">
            <div className="field-grid">
              <NumberField
                variant="panel"
                value={Math.round(node.w)}
                min={40}
                max={page.width}
                live
                label="W"
                ariaLabel="W"
                onValue={(v, commit) => {
                  // 锁着就按当前比例一起改高（跟"拖角时 Shift"是同一个意思，这里是显式开关）
                  const h =
                    aspectLock && node.w > 0
                      ? Math.max(16, Math.round((v * node.h) / node.w))
                      : node.h
                  onNodeBox({ ...node, w: v, h }, commit)
                }}
              />
              <NumberField
                variant="panel"
                value={Math.round(node.h)}
                min={16}
                max={page.height}
                live
                label="H"
                ariaLabel="H"
                onValue={(v, commit) => {
                  const w =
                    aspectLock && node.h > 0
                      ? Math.max(40, Math.round((v * node.w) / node.h))
                      : node.w
                  onNodeBox({ ...node, w, h: v }, commit)
                }}
              />
            </div>
            {/* 「尺寸」后面那枚锁：icon only，选中态走 `.icon-button.active`（蓝底蓝字，
                跟「新增组件」/「锁定宽高比例」同一配方） */}
            <IconButton
              unstyled
              hideTitle
              label="锁定比例"
              className={`icon-button size-lock${aspectLock ? ' active' : ''}`}
              data-tooltip={aspectLock ? '解除锁定比例' : '锁定比例'}
              aria-pressed={aspectLock}
              onClick={() => setAspectLock((v) => !v)}
            >
              <DbIcon name={aspectLock ? 'lock' : 'unlock'} />
            </IconButton>
          </FieldRow>
        </CollapsibleSection>
      )}

      {/* 类 2「对齐参考」：主标题同款；「所选组件」select 移到**主标题同一行靠右**
          （用户 2026-10-13："这个所选组件放到和主标题同一行靠右"）——标题已经说明它是什么，
          行里不再重复标签；水平 / 垂直 / 分散 / 统一尺寸四行仍是"二级标题 + icon-only 按钮"。 */}
      <CollapsibleSection
        className="property-section"
        headClassName="group-head"
        bodyClassName="group-body"
        title={<span className="group-title">对齐参考</span>}
        chevronClassName="icon"
        open={open.align}
        onToggle={() => onToggleSection('align')}
        /* 「所选组件」select 是这个分区的**控件**（不是块头动作）：收起时跟着内容一起收
           （数据洞察块头那枚 ⋯ 菜单不同 —— 它是"块头动作"，收起时留着）。 */
        right={
          open.align ? (
            <Select
              className="small-select"
              size="sm"
              showCheck
              /* 浮层按左侧栏那份单选菜单画：纯文字 + 行尾一枚勾（用户 2026-11-10：
                 "把图一这个改成图二侧边栏的这个样式……然后 icon 不要，纯文字就行"）。
                 行首图标是上一版加的，已去掉 —— 那一档菜单的辨识靠文字，不靠图标。 */
              variant="menu"
              ariaLabel="对齐参考"
              value={alignTarget}
              options={[
                { value: 'selection', label: '所选组件' },
                { value: 'canvas', label: '整个画布' },
              ]}
              onChange={(v) => onAlignTarget(v as 'selection' | 'canvas')}
            />
          ) : null
        }
      >
        {ALIGN_GROUPS.map(({ title, buttons }) => (
          <FieldRow key={title} label={title} labelClassName="group-subtitle">
            <div className="align-grid align-grid--3">
              {buttons.map(([action, icon, label]) => (
                <IconButton
                  key={action}
                  unstyled
                  hideTitle
                  label={label}
                  className="icon-button"
                  data-tooltip={label}
                  disabled={node.locked}
                  onClick={() => onAlign(action)}
                >
                  <DbIcon name={icon} />
                </IconButton>
              ))}
            </div>
          </FieldRow>
        ))}

        <FieldRow label="分散" labelClassName="group-subtitle">
          <div className="align-grid align-grid--2">
            {DISTRIBUTE_BUTTONS.map(({ axis, icon, label }) => (
              <IconButton
                key={axis}
                unstyled
                hideTitle
                label={label}
                className="icon-button"
                data-tooltip={label}
                disabled={node.locked}
                onClick={() => onDistribute(axis)}
              >
                <DbIcon name={icon} />
              </IconButton>
            ))}
          </div>
        </FieldRow>

        <FieldRow label="统一尺寸" labelClassName="group-subtitle">
          <div className="align-grid align-grid--2">
            {EQUAL_SIZE_BUTTONS.map(({ axis, icon, label }) => (
              <IconButton
                key={axis}
                unstyled
                hideTitle
                label={label}
                className="icon-button"
                data-tooltip={label}
                disabled={node.locked}
                onClick={() => onEqualSize(axis)}
              >
                <DbIcon name={icon} />
              </IconButton>
            ))}
          </div>
        </FieldRow>

        {node.locked && <div className="hint-text">组件已锁定，位置与尺寸不可改。</div>}
      </CollapsibleSection>
    </>
  )
}
