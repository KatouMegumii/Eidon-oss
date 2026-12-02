import type { ReactNode } from 'react'
import {
  splitRef,
  type FieldConflict,
  type JoinMap,
  type VisualSource,
} from '../../lib/joinBuilder'
import { JoinCanvas, type CanvasNotice, type NodePos, type ViewState } from './JoinCanvas'

/**
 * 可视化关联（§4A G2 的低代码入口，Stage 3）：数据层 + 已配好的片段行。
 *
 * 画布本身在 `JoinCanvas.tsx`（可拖可缩放的节点画布、贝塞尔连线、连接器胶囊）。
 * 这里只负责：把来源/关联/片段整理成画布要的形状，把**已经存在**的片段行和如实提示排在
 * 画布下面。
 *
 * 原来画布下面那条"＋ 筛选／类型转换／派生列／去重"的工具条已经拿掉，取而代之的是页头那两枚
 * 按钮（**筛选** / **新建字段**）+ 各自的列表弹窗（`FragmentListDialog`）：片段不再以常驻行的
 * 形式挤在画布下面，而是"按需摊开一屏看全"。所以这里只留画布与如实提示（配了没生效、名字
 * 撞了还没起名字的列）——片段本身归弹窗管。
 *
 * 去重（`dedup`）那一类不再出现在界面上：它会**改变行数**（`QUALIFY row_number() = 1`），
 * 藏在"字段级"入口里骗人。`buildSql` 仍然支持它（老状态不作废），但没有创建入口。
 */

/**
 * 卡片字段列表里的一行：这一列**在产物里叫什么**、**进不进产物**。
 *
 * 与 `columns`（这张表有哪些列）是两件事：`columns` 管"表里有什么"（关联键、条件用得上），
 * 这一份管"产物的列叫什么、进不进产物"——它就是生成那段 SQL 的 SELECT 清单。
 */
/** 牌子上每张表最多摆几个列名做样本（超了只报个数：`等 N 个`）。 */
const NOTICE_SAMPLE = 2

/** 画布布局（卡片位置 + 视野）：向导持有，切模式不丢。 */

export interface JoinCanvasLayout {
  nodes: Record<string, NodePos>
  view: ViewState
  setNodes: React.Dispatch<React.SetStateAction<Record<string, NodePos>>>
  setView: React.Dispatch<React.SetStateAction<ViewState>>
  /** 视野还是"自动"的吗（用户动过画布就不是）——见 `JoinCanvas` 里那段注释。 */
  autoViewRef: React.MutableRefObject<boolean>
}

export interface CardField {
  /** 来源里的列名（`AS` 之前的那个名字）。 */
  column: string
  /** 产物里的名字（用户改过的优先，没改过就是列名）。 */
  name: string
  /** 进产物吗（行首那枚 tick box）。 */
  visible: boolean
  /**
   * 这一列与别人**同名、又还没起名字**：它没进产物（`buildSql` 不猜名字），这一行标红等人
   * 起名字。tick 照常能点（把这一列勾掉也是一种了结）。
   */
  conflict?: string
}

export interface JoinPanelSource extends VisualSource {
  /** 给人看的名字（数据集名）。 */
  datasetName: string
  /** 版本标签（v1、v2…）。 */
  versionLabel: string
  /** 当前用的版本 id（卡片上换版本时要用）。 */
  versionId?: string
  /** 这份数据集还有哪些 ready 版本可选（只有一个就不摆在卡片上）。 */
  versions?: Array<{ value: string; label: string }>
  /** 卡片字段列表那一份（不传就只列列名：没有 tick、也没有就地改名）。 */
  fields?: CardField[]
}

export function CompositeJoinPanel({
  sources,
  joins,
  layout,
  onEditTable,
  onRemoveSource,
  selectedAlias = null,
  onSelectTable,
  onMakePrimary,
  onAliasRename,
  onVersionChange,
  onFieldToggle,
  onFieldRename,
  head,
  actions,
  emptyHint = '还没有数据源',
  cornerRef,
  /** 名字撞了、还没起名字的列（它们没进产物，如实显示出来）。 */
  conflicts,
  inertFragments,
  /** 宿主另外要说的事实（例如"某张表的关联条件还没设好"）。 */
  extraNotices = [],
}: {
  sources: JoinPanelSource[]
  /** 关联表：键 = **本表**别名（每份非主表来源一条线，左表恒为主表）。 */
  joins: JoinMap
  /** 画布布局（卡片位置 + 视野）交给宿主持有：切模式回来还是原样。见 `JoinCanvas` 的 `layout`。 */
  layout?: JoinCanvasLayout
  /** 点画布上卡片头的**链接图标** → 打开这张表的关联配置弹窗（点卡片本身是"选中"）。 */
  onEditTable?: (alias: string) => void
  /** 胶囊弹层里当场改的连接方式 / 条件（按子表别名发回去）。 */
  /** 画布上卡片右上角的 ✕：把这份来源移出这次关联。 */
  onRemoveSource?: (alias: string) => void
  /** 选中的表（别名）：卡片外面一圈蓝描边，互斥。 */
  selectedAlias?: string | null
  /** 点卡片 = 选中它（拖动不算）；点画布空白 = 传 `null` 取消选中。 */
  onSelectTable?: (alias: string | null) => void
  /** 点卡片上的徽章 = 把这张表设为主表。 */
  onMakePrimary?: (alias: string) => void
  /** 卡片标题就地改别名（= SQL 里的表名）。 */
  onAliasRename?: (alias: string, next: string) => void
  /** 卡片元信息行上换版本（原地换）。 */
  onVersionChange?: (alias: string, versionId: string) => void
  /** 卡片字段列表上那两个动作（**按来源**：状态是"哪份来源的哪一列"）。 */
  onFieldToggle?: (alias: string, column: string, visible: boolean) => void
  /** 卡片字段列表里就地改这一列在产物里的名字。 */
  onFieldRename?: (alias: string, column: string, next: string) => void
  /** 中间这格页头里的东西（模式切换 + 这一页的动作）：由向导挂进来。 */
  head?: ReactNode
  /** 画布**右上角**那一组动作（添加数据源 / 新建筛选 / 新建字段）：由向导挂进来。 */
  actions?: ReactNode
  /** 空态那一句话（默认"还没有数据源"；读数据集失败时由宿主换成那句事实）。 */
  emptyHint?: string
  /** 左上角那组动作**外框**的 ref：宿主把它交给"选择数据源"那个下拉，让浮层与这组按钮上对齐。 */
  cornerRef?: React.Ref<HTMLDivElement>
  /**
   * 名字撞了、又还没起名字的列：**不猜**（不自动加后缀），那一列没进产物。
   * 卡片上那一行标红，等人起名字或者干脆勾掉。
   */
  conflicts: FieldConflict[]
  /** 配了但没生效的片段（界面要如实说，不能让人以为"设了筛选却没生效"） */
  inertFragments: string[]
  /** 宿主另外要说的事实（例如"某张表的关联条件还没设好"）——只写事实，不给指示。 */
  extraNotices?: CanvasNotice[]
}) {
  /**
   * 画布左下角那枚警告牌要显示的**事实**（点一下才展开）。
   *
   * 只写"发生了什么"，不写"你该去哪儿点哪个按钮"（用户："你就给报错信息就好了，精简一点，
   * 不要告诉用户要去哪搞了，用户不是傻子"）。
   *
   * 结构：**结论一行**（计数在前）+ 明细**按来源分组、一条一行**。原来是 `…：a.b、a.c、a.d…`
   * 串成一句，表名前缀跟着每条明细重复一遍，44 个重名的那次直接糊成一团（用户："这个通知感觉
   * 抓不到重点"）——所以表名提到组名上写一次，明细只写列名。
   */
  const notices: CanvasNotice[] = []
  if (conflicts.length > 0) {
    const byAlias = new Map<string, string[]>()
    for (const c of conflicts) {
      const items = byAlias.get(c.alias) ?? []
      // 派生列没有表（`alias` 空）：那条明细就写它的名字
      items.push(c.column)
      byAlias.set(c.alias, items)
    }
    notices.push({
      title: `${conflicts.length} 个字段同名没进产物`,
      /* 表名一行，后面跟两三个列名做样本 + 个数（用户给的形状："销售明细：a字段、b字段等 xx 个"）。
         列名清单不再铺在牌子上：**就地**那行红字写着是哪一列（用户选的"就地优先"）。 */
      lines: [...byAlias].map(([label, items]) => {
        const sample = items.slice(0, NOTICE_SAMPLE)
        const head = `${label ? `${label}：` : ''}${sample.join('、')}`
        return items.length > sample.length ? `${head}等 ${items.length} 个` : head
      }),
      /** 排序见 `CanvasNotice.rank`：字段同名是**结果**，线没接上（1）才是原因，原因先报。 */
      rank: 2,
    })
  }
  // 片段那条本来就是一句整话（"类型转换的列「a.站点」不在输出列里…"）：只有结论，没有明细
  for (const frag of inertFragments) notices.push({ title: frag, rank: 3 })
  notices.push(...extraNotices)

  /**
   * 某个别名下**参与关联**的列，以及这些列**连到谁**（左右两侧都算）。
   *
   * 卡片上那一行键原来只写列名（`区域`），看不出"跟谁连"——用户："链接这里，谁和谁链接在卡片上
   * 是不是能展示的更好一点"。所以这里顺手把对端一起算出来：`{ column: '区域', other: '销售明细',
   * otherColumn: '区域' }`，卡片上写「区域 ⟷ 销售明细」，完整那对（`区域 = 销售明细.区域`）
   * 留在悬浮说明里。
   */
  const keyLinks = Object.fromEntries(
    sources.map((source) => {
      const out: Array<{ column: string; other: string; otherColumn: string }> = []
      for (const join of Object.values(joins)) {
        for (const c of join.conditions) {
          const left = splitRef(c.left)
          const right = splitRef(c.right)
          if (!left || !right) continue
          if (left.alias === source.alias) {
            out.push({ column: left.column, other: right.alias, otherColumn: right.column })
          }
          if (right.alias === source.alias) {
            out.push({ column: right.column, other: left.alias, otherColumn: left.column })
          }
        }
      }
      return [source.alias, out]
    }),
  )

  /** 某个别名下**参与关联**的列（左右两侧都算——左侧可能引用的是更早的来源）。 */
  const keys = Object.fromEntries(
    sources.map((source) => [
      source.alias,
      Array.from(
        new Set(
          Object.values(joins)
            .flatMap((join) => join.conditions.flatMap((c) => [c.left, c.right]))
            .filter((ref) => ref.split('.')[0] === source.alias)
            .map((ref) => ref.split('.').slice(1).join('.')),
        ),
      ).filter(Boolean),
    ]),
  )

  /**
   * 画布**一直在**：加进来一份数据源就画一张卡片（用户："一直显示这个面板，每添加一个数据集，
   * 就放一个卡片进去"）。以前要凑够两个来源才画，于是"我只选了一份"那一眼什么都看不到——
   * 关联是后面的事，看自己选了什么不该等。
   *
   * 一个来源都没有时画布上没有卡片可画，就只说一句怎么开始。
   */
  /** 这一页的动作组（添加数据源 / 新建筛选 / 新建字段）：挂在画布**左上角**，而且**一直在**。 */
  const corner = actions ? (
    <div className="jcanvas__corner" ref={cornerRef}>
      {actions}
    </div>
  ) : null

  return (
    <div className={`cjoin${sources.length === 0 ? ' cjoin--empty' : ''}`}>
      <PanelHead head={head} />
      {/* `cjoin__stage` 是**稳定的一层**：空态 ↔ 有来源 只换里面那块画布，动作组留在同一层里。
          否则"加完第一份来源"会把动作组连同它内部状态（打开着的下拉）一起重挂 —— 实测：加了一份
          之后选择数据源的下拉自己关了。 */}
      <div className="cjoin__stage">
        {sources.length === 0 ? (
          <div className="jcanvas">
            <p className="empty-hint">{emptyHint}</p>
          </div>
        ) : (
          <JoinCanvas
            sources={sources}
            joins={joins}
            keys={keys}
            keyLinks={keyLinks}
            layout={layout}
            onEditTable={onEditTable}
            onRemoveSource={onRemoveSource}
            selected={selectedAlias}
            onSelectTable={onSelectTable}
            onMakePrimary={onMakePrimary}
            onAliasRename={onAliasRename}
            onVersionChange={onVersionChange}
            onFieldToggle={onFieldToggle}
            onFieldRename={onFieldRename}
            notices={notices}
          />
        )}
        {corner}
      </div>

      {/* 画布下面**不再铺说明文字**（用户："这个提示不要了……你好喜欢放很多文字在 ui 里啊，
          不要搞太多文字，用户会累的"）：这三类问题都收进画布左上角那枚小警告牌，
          hover 才看到具体是什么（见 `notices`）。 */}
    </div>
  )
}

/**
 * 中间这一格的页头（与左右两列同一套 `.phead`：40px 高 + 一条 default 分界线）。
 *
 * 里面的东西由向导挂进来（`head`）：模式切换（可视化关联 / 自定义 SQL）在左、这一页的动作
 * （查看 SQL / 格式化 + 运行预览）在右。用户："按照我画的，移动这两块，然后上面那一行就不要了"
 * —— 原来这两组东西各自占一行的顶部，现在收到中间这格的页头里，顶部那一行整行去掉。
 */
function PanelHead({ head }: { head?: ReactNode }) {
  return <div className="phead">{head}</div>
}
