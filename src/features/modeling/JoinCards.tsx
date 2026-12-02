/**
 * 关联画布上的两枚"零件"：连线中点的胶囊（`JoinPill`）与来源卡片（`SourceCard`）。
 *
 * 从 `JoinCanvas.tsx` 拆出（2026-10-22，大文件拆分第 3 刀）。两者都只吃 props、
 * 不碰画布的视口/拖拽状态，所以能整块搬走；卡片自己的尺寸变化通过 `onBoxChange` 回报。
 */
import { memo, useRef, useState } from 'react'
import { ArrowLeftRight, ChevronUp, Database, Zap, Trash2 } from 'lucide-react'
import { Select } from '../../components/controls/Select'
import { Badge, BadgeButton } from '../../components/controls/Badge'
import type { CardField, JoinPanelSource } from './CompositeJoinPanel'
import { Button } from '../../components/controls/Button'

export const JoinPill = memo(function JoinPill({
  parent,
  child,
  typeLabel,
  summary,
  left,
  color,
  dim = false,
  onEdit,
  onHover,
}: {
  /** 左表别名（恒为主表）。 */
  parent: string
  /** 右表别名（这条线属于它）。 */
  child: string
  /** 连接方式的中文名（`左连接`）。 */
  typeLabel: string
  /** 条件读成话：`会员ID = 会员ID`（空 = 还没设条件）。 */
  summary: string
  left: { x: number; y: number }
  color: string
  /** 聚焦在别处时淡出去（`pages.css` 的 `.cjoin__pill--dim`）。 */
  dim?: boolean
  /** 点胶囊 → 配置这条线（宿主按**右表别名**打开弹窗）。 */
  onEdit?: () => void
  /** 鼠标压在这条线上（聚焦联动：这条线 + 它两端的那张卡）。 */
  onHover?: (on: boolean) => void
}) {
  const known = summary !== ''
  const title = known
    ? `${parent} → ${child}：${typeLabel}（${summary}）`
    : `${parent} → ${child} 还没设关联条件`
  return (
    <div
      className="jcanvas__pill"
      style={{ left: left.x, top: left.y }}
      onPointerEnter={() => onHover?.(true)}
      onPointerLeave={() => onHover?.(false)}
    >
      <button
        type="button"
        className={`cjoin__pill${known ? '' : ' cjoin__pill--empty'}${
          dim ? ' cjoin__pill--dim' : ''
        }`}
        aria-label={`配置 ${child} 的关联`}
        title={title}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={onEdit}
      >
        {/* 颜色走 CSS 变量而不是内联 `color`：内联样式会**压过**后写的类规则，"
            "淡出去"（`.cjoin__pill--dim`）和 hover 那两档就都改不动它了 */}
        <span
          className="cjoin__pill-glyph"
          style={{ '--join-color': color } as React.CSSProperties}
          aria-hidden="true"
        >
          ⋈
        </span>
        {known ? typeLabel : '未设条件'}
      </button>
    </div>
  )
})

/** 一张来源卡片：默认只列参与关联的键，其余折起来（可搜索）；拖卡片头 = 挪这个节点。 */
export function SourceCard({
  source,
  keys,
  keyLinks = [],
  badge,
  badgeTitle,
  /** 主表：徽章用与左列星标同一枚金黄（用户："颜色用左侧主表标志一样的颜色"）。 */
  primary = false,
  onRemove,
  onDragStart,
  onBoxChange,
  /** 这张卡被选中了吗（选中 = 卡片外面一圈蓝描边，一次只有一张）。 */
  selected = false,
  /** 点卡片 = 选中（拖动不算）。 */
  onSelect,
  /** 点徽章 = 把这张表设为主表。 */
  onMakePrimary,
  /** 就地改别名（= SQL 里的表名）。 */
  onAliasRename,
  /** 换版本（这份数据集的其他 ready 版本）。 */
  onVersionChange,
  /** 字段列表里勾/去一列（它进不进产物）。 */
  onFieldToggle,
  /** 字段列表里就地改一列在产物里的名字。 */
  onFieldRename,
}: {
  source: JoinPanelSource
  keys: string[]
  /** 每一行键连到谁（卡片上写「列 ⟷ 对端表」）。 */
  keyLinks?: Array<{ column: string; other: string; otherColumn: string }>
  badge: string
  badgeTitle: string
  primary?: boolean
  onRemove?: () => void
  onDragStart: (e: React.PointerEvent) => void
  /** 卡片自己的盒子变了（展开/收起字段列表）——画布靠它重排 + 重算视野。 */
  onBoxChange?: () => void
  selected?: boolean
  onSelect?: () => void
  onMakePrimary?: () => void
  onAliasRename?: (next: string) => void
  onVersionChange?: (versionId: string) => void
  onFieldToggle?: (column: string, visible: boolean) => void
  onFieldRename?: (column: string, next: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  /** 正在就地改别名（点标题进入）。 */
  const [editingAlias, setEditingAlias] = useState(false)
  const [aliasDraft, setAliasDraft] = useState('')
  /** 正在就地改**字段名**（点字段名进入，与上面那条同一套）。 */
  const [editingField, setEditingField] = useState<string | null>(null)
  const [fieldDraft, setFieldDraft] = useState('')
  /**
   * 按下时的位置：**点一下 = 选中这张卡，拖一下 = 挪这张卡**。
   *
   * 分辨办法还是位移（用户："拖动的时候，不能算它被选中"）：松手时几乎没动 = 点。
   * 卡片头同时也是拖动把手，所以按下的位置在卡片上、拖动只从头开始。
   */
  const pressRef = useRef<{ x: number; y: number } | null>(null)
  const alias = source.alias.trim() || source.datasetName
  /** 表名被改过（与数据集名不同）→ 下面那行补上"来自哪份数据"。 */
  const renamed = alias !== source.datasetName
  const q = query.trim().toLowerCase()
  /**
   * 字段列表要画的行。
   *
   * 宿主给了 `fields` 就用它（每行带"在产物里叫什么 / 进不进产物"）；没给就退回纯列名清单
   * （没有 tick、也不能就地改名）——那种情况下这一格只是一份"表里有哪些列"的清单。
   */
  const rows: CardField[] =
    source.fields ?? source.columns.map((column) => ({ column, name: column, visible: true }))
  const list =
    q === ''
      ? rows
      : rows.filter((r) => r.column.toLowerCase().includes(q) || r.name.toLowerCase().includes(q))
  /**
   * 折起来那一行写的是**总字段数**（用户："有了链接键后，+ xx字段就会去掉链接键的那个数量，
   * 这样不符合我的预期，就展示总字段数就好了"）——它说的是"这张表有多少列"，
   * 而不是"还有多少列没在上面列着"。
   */
  const total = rows.length
  /** 表头那枚勾只管**这一屏看得见的行**（搜索过的也一样）——与右列原来那条同一套口径。 */
  const allOn = list.length > 0 && list.every((r) => r.visible)
  const someOn = list.some((r) => r.visible)

  return (
    <section
      className={`cjoin__card${selected ? ' cjoin__card--sel' : ''}`}
      // 点卡片 = 选中。卡内**自己有点击含义**的东西（✕、徽章、链接图标、输入框、下拉）不参与选中；
      // 拖动（位移 > 4px）也不算点击——用户："拖动的时候，不能算它被选中"。
      //
      // 两件事都必须在**捕获阶段**做：
      // 1) 记按下位置——卡片头那个拖动把手会 `stopPropagation()`（它不想让画布跟着平移），
      //    冒泡阶段就收不到这一次按下，于是"点卡片头完全没反应，只有点字段列表那一片才选得中"
      //    （用户实测报的）；
      // 2) 拖这张卡——**整张卡都是拖动把手**（原来只有卡片头能拖）：从卡片正文上按下再拖，
      //    以前既没开始拖卡片、也没锁住文字，浏览器就把卡上的字选中了
      //    （用户："拖动的时候有概率触发选中卡片文字"）。卡内自己的控件照旧不抢。
      onPointerDownCapture={(e) => {
        pressRef.current = { x: e.clientX, y: e.clientY }
        if ((e.target as HTMLElement).closest('button, input, textarea, select, .sel')) return
        onDragStart(e)
      }}
      onPointerUp={(e) => {
        const from = pressRef.current
        pressRef.current = null
        if (!onSelect || !from) return
        if ((e.target as HTMLElement).closest('button, input, textarea, select, .sel')) return
        if (Math.abs(e.clientX - from.x) + Math.abs(e.clientY - from.y) > 4) return
        onSelect()
      }}
    >
      {/* 卡片头是**显式的**拖动把手（整张卡其实都能拖，见上面的捕获阶段）；点它不开关联弹窗 ——
          关联归连线上那枚胶囊管 */}
      <header className="cjoin__card-head" title="拖我移动这张表">
        {/* 一律是**数据集自己那枚图标**（与侧栏「数据集」入口同一个符号），纯展示：
            **不可点、没有 hover**（用户："卡片上表示链接状态的 icon 不用了，统一都用单主表的那个
            数据集，然后也不需要可点击了，就纯展示，也不要hover样式"）。关联状态看线上的胶囊。 */}
        <span
          className="cjoin__card-icon"
          aria-hidden="true"
          title={`数据源：${source.datasetName} ${source.versionLabel}`}
        >
          <Database size={14} />
        </span>
        <div className="cjoin__card-titlebox">
          <div className="cjoin__card-line">
            {/* 标题写**表名**（= 左列那行的名字，SQL 里引用的就是它），不是数据集名：
                用户在左列把名字改了，画布上却还写着旧的数据集名 —— "可视化页面没有同步更新"。
                数据来源改在下面那行说明里（改过名才显示，没改时它与标题同值、写两遍是噪音）。 */}
            {onAliasRename && editingAlias ? (
              <input
                className="cjoin__card-rename"
                value={aliasDraft}
                aria-label={`改卡片表名 ${source.datasetName} ${source.versionLabel}`}
                title="SQL 里的表名（回车或点开别处即生效）"
                spellCheck={false}
                autoFocus
                onChange={(e) => setAliasDraft(e.target.value)}
                onPointerDown={(e) => e.stopPropagation()}
                onBlur={() => {
                  const next = aliasDraft.trim()
                  if (next && next !== alias) onAliasRename(next)
                  setEditingAlias(false)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
                }}
              />
            ) : onAliasRename ? (
              <button
                type="button"
                className="cjoin__card-title cjoin__card-title--edit"
                title={`SQL 里的表名（点一下改）· 数据来源：${source.datasetName} ${source.versionLabel}`}
                aria-label={`改卡片表名 ${source.datasetName} ${source.versionLabel}`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  setAliasDraft(alias)
                  setEditingAlias(true)
                }}
              >
                {alias}
              </button>
            ) : (
              <span className="cjoin__card-title" title={`SQL 里的表名：${alias}`}>
                {alias}
              </span>
            )}
            {/* 版本：跟在名字后面、徽章前面（用户："把版本信息放在名称和主表这个中间吧，
                不需要选的，也放进去"）。多个 ready 版本时是下拉，只有一个时就是一行文字 */}
            {onVersionChange && (source.versions?.length ?? 0) > 1 ? (
              <Select
                value={source.versionId ?? ''}
                options={source.versions ?? []}
                onChange={onVersionChange}
                ariaLabel={`卡片版本 ${source.datasetName} ${source.versionLabel}`}
                title={`换版本（当前 ${source.versionLabel}）`}
                size="sm"
                className="cjoin__card-verpick"
              />
            ) : (
              <span className="cjoin__card-ver" title={`版本：${source.versionLabel}`}>
                {source.versionLabel}
              </span>
            )}
            {/* 徽章：既是"这张表是什么角色"，也是**换主表**的按钮（用户："通过卡片的徽章去选主表"） */}
            {onMakePrimary ? (
              <BadgeButton
                tone="gray"
                className="cjoin__card-badge cjoin__card-badge--pick"
                aria-label={`设为主表 ${source.datasetName} ${source.versionLabel}`}
                title={badgeTitle}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={onMakePrimary}
              >
                {badge}
              </BadgeButton>
            ) : (
              <Badge
                tone={primary ? undefined : 'gray'}
                className={`cjoin__card-badge${primary ? ' cjoin__card-badge--primary' : ''}`}
                title={badgeTitle}
              >
                {badge}
              </Badge>
            )}
          </div>
          {/* 只给"改过名"的卡片补一句数据来源（没改名时名字就是数据集名，写两遍是噪音） */}
          {renamed && (
            <div
              className="cjoin__card-meta"
              title={`数据来源：${source.datasetName} ${source.versionLabel} · ${source.columns.length} 个字段`}
            >
              {source.datasetName}
            </div>
          )}
        </div>
        {onRemove && (
          <button
            type="button"
            className="cjoin__card-del"
            aria-label={`移除来源 ${source.datasetName} ${source.versionLabel}`}
            title="移除这个来源"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={onRemove}
          >
            <Trash2 size={14} />
          </button>
        )}
      </header>

      <div className="cjoin__keys">
        {keys.length > 0 ? (
          keys.map((key) => {
            /**
             * 这一行键**连到谁**（用户："谁和谁链接在卡片上是不是能展示的更好一点"）：
             * 写「区域 ⟷ 销售明细」，完整那一对留在悬浮说明里。
             * 同一个键被多条线用到（主表的列可能出现在好几条 ON 里）时，对端按顺序列出来。
             */
            const links = keyLinks.filter((l) => l.column === key)
            /**
             * 对端写**表.列**（用户："你依然看不出来是哪个字段对哪个字段啊"）。
             *
             * 之前这里只写对端**表名**（`区域 ⟷ 销售明细、门店流水`），
             * 一行里两个对端的列名全丢了 —— 一列对多张表时更是看不出来谁对谁的哪一列。
             * 现在一条线写一对：`销售明细.区域`，多个对端按顺序排开、装不下省略号。
             */
            const pairs = Array.from(new Set(links.map((l) => `${l.other}.${l.otherColumn}`))).map(
              (pair) => {
                const at = pair.lastIndexOf('.')
                return { table: pair.slice(0, at), column: pair.slice(at + 1) }
              },
            )
            return (
              <div
                className="cjoin__key"
                key={key}
                title={
                  links.length > 0
                    ? links.map((l) => `${key} = ${l.other}.${l.otherColumn}`).join('，')
                    : `${key}（参与关联）`
                }
              >
                <span className="cjoin__key-ico" aria-hidden="true">
                  Aa
                </span>
                <span className="cjoin__key-name">{key}</span>
                {pairs.length > 0 && (
                  <>
                    {/* 箭头与键标记都换成 SVG：文字符号在不同机器上基线和字重都不一样，
                        用户点过名"箭头也没居中对齐、小闪电和箭头都太小了"。 */}
                    <ArrowLeftRight className="cjoin__key-tie" size={14} aria-hidden="true" />
                    {/* 一对写成一个整体：**表名可以被省略号截，列名不许截** —— 装不下时截掉表名，
                        还能看到 `…store_id`；反过来截掉列名，就白写这一行了。 */}
                    <span className="cjoin__key-other">
                      {pairs.map((p, i) => (
                        <span className="cjoin__key-pair" key={`${p.table}.${p.column}`}>
                          {i > 0 && (
                            <span className="cjoin__key-sep" aria-hidden="true">
                              、
                            </span>
                          )}
                          <span className="cjoin__key-tbl">{p.table}</span>
                          <span className="cjoin__key-dot" aria-hidden="true">
                            .
                          </span>
                          <span className="cjoin__key-col">{p.column}</span>
                        </span>
                      ))}
                    </span>
                  </>
                )}
                <span className="cjoin__key-spacer" />
                <Zap className="cjoin__key-tag" size={14} aria-hidden="true" />
              </div>
            )
          })
        ) : (
          /* 空键这一格也是**就地**说事的地方：一条线没设条件时，它的列就不进产物
             （用户选了"就地优先"——牌子上只报计数，真正的说明落在这一格上）。
             主表不写这句：主表自己从来没有键，它的列照旧进产物。 */
          <div
            className="cjoin__key cjoin__key--empty"
            title={primary ? undefined : '这条线还没设条件，它的列暂时不进产物'}
          >
            未设键
          </div>
        )}
      </div>

      {/**
       * 字段列表的入口。
       *
       * 有"还没在上面列出来的列"就写数量（`＋ N 个字段`）；**一列都不差**（整张表的列都是关联键、
       * 已经在那几行里列着）时也得留一个口子：那一格里能勾、能改名，而卡片的字段列表现在是
       * "这一列进不进产物、叫什么"的**唯一**入口——够不着就等于这些列没法管。
       */}
      {!open && rows.length > 0 && (
        <button
          type="button"
          className="cjoin__more"
          title="展开全部字段（可搜索）"
          onClick={() => {
            setOpen(true)
            onBoxChange?.()
          }}
        >
          {`＋ ${total} 个字段`}
        </button>
      )}

      {open && (
        <div className="cjoin__cols">
          {/* 搜索框与「收起」同一行：收起是 icon only（hover 才有底，与页头那几枚同一档）；
              行首那枚勾是**列表表头**上的全选 / 全不选（与下面每行行首那枚同一列、同一档大小）。 */}
          <div className="cjoin__search-row">
            {onFieldToggle && list.length > 0 && (
              <input
                type="checkbox"
                className="cjoin__col-tick cjoin__col-tick--all"
                checked={allOn}
                // 半勾：一部分进了产物、一部分没进。只有全勾/全不勾两种状态的话，
                // 这两种情况看起来一模一样。
                ref={(el) => {
                  if (el) el.indeterminate = someOn && !allOn
                }}
                aria-label={allOn ? `全部不保留 ${alias}` : `全部保留 ${alias}`}
                title={allOn ? '全部不保留' : '全部保留'}
                onPointerDown={(e) => e.stopPropagation()}
                onChange={() => {
                  const next = !allOn
                  for (const r of list) {
                    if (r.visible !== next) onFieldToggle(r.column, next)
                  }
                }}
              />
            )}
            <input
              className="cjoin__search"
              type="search"
              value={query}
              placeholder="搜索字段"
              aria-label={`搜索 ${source.datasetName} 的字段`}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Button
              type="button"
              variant="tool"
              iconOnly
              className="cjoin__search-btn"
              aria-label="收起字段"
              title="收起字段"
              onClick={() => {
                setOpen(false)
                setQuery('')
                setEditingField(null)
                onBoxChange?.()
              }}
            >
              <ChevronUp size={14} />
            </Button>
          </div>
          <div className="cjoin__cols-list">
            {list.map((r) => {
              const isKey = keys.includes(r.column)
              /** 悬停要说清"这是哪一列"：显示的是**产物里的名字**，原名得留在这儿。 */
              const rowTitle = r.conflict
                ? `${r.column}：${r.conflict}`
                : isKey
                  ? `${r.column}（参与关联）`
                  : r.column
              return (
                <div
                  key={r.column}
                  className={`cjoin__col${isKey ? ' cjoin__col--key' : ''}${
                    r.conflict ? ' cjoin__col--conflict' : ''
                  }`}
                  title={rowTitle}
                >
                  {onFieldToggle && (
                    <input
                      type="checkbox"
                      className="cjoin__col-tick"
                      checked={r.visible}
                      aria-label={`保留字段 ${alias}.${r.column}`}
                      title={r.conflict ?? '进产物'}
                      onPointerDown={(e) => e.stopPropagation()}
                      onChange={(e) => onFieldToggle(r.column, e.target.checked)}
                    />
                  )}
                  {editingField === r.column ? (
                    <input
                      className="cjoin__col-rename"
                      value={fieldDraft}
                      aria-label={`改字段名 ${alias}.${r.column}`}
                      title="产物里的列名（回车或点开别处即生效）"
                      spellCheck={false}
                      autoFocus
                      onChange={(e) => setFieldDraft(e.target.value)}
                      onPointerDown={(e) => e.stopPropagation()}
                      onBlur={() => {
                        const next = fieldDraft.trim()
                        if (next !== '' && next !== r.name) onFieldRename?.(r.column, next)
                        setEditingField(null)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
                      }}
                    />
                  ) : onFieldRename ? (
                    <button
                      type="button"
                      className="cjoin__col-name cjoin__col-name--edit"
                      aria-label={`字段名 ${alias}.${r.column}`}
                      title={
                        r.conflict
                          ? r.conflict
                          : r.name === r.column
                            ? '产物里的列名（点一下改）'
                            : `原列名 ${r.column}（点一下改产物里的列名）`
                      }
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => {
                        setFieldDraft(r.name)
                        setEditingField(r.column)
                      }}
                    >
                      {r.name}
                    </button>
                  ) : (
                    <span className="cjoin__col-name">{r.name}</span>
                  )}
                  <span className="cjoin__col-spacer" />
                  {isKey && (
                    <span className="cjoin__col-tag" aria-hidden="true">
                      ⌁
                    </span>
                  )}
                </div>
              )
            })}
            {list.length === 0 && <div className="cjoin__cols-empty">没有匹配的字段</div>}
          </div>
        </div>
      )}
    </section>
  )
}
