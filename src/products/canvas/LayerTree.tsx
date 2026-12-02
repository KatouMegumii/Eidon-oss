import { useRef } from 'react'
import { useCollapseAnim } from '../../lib/anim'
import type { PageNode } from '../../lib/pageLayoutApi'
import { nodeIcon, nodeLabel } from '../../lib/pageEditor/nodes'
import type { LayerBranch } from '../../lib/pageEditor/groups'
import { IconButton } from '../../components/controls/IconButton'
import { DbIcon } from './dbIcons'

/**
 * 图层树的行（用户 2026-10-13 第二轮，2026-11-09 换成**嵌套**渲染）。
 *
 * 为什么从一个拍平的 `rows.map(...)` 拆出来、还拆成递归组件：
 * 展开 / 收起的动画"直接搬左边那套"（用户 2026-11-09："能不能直接把左边的搬过来，这样体感一样"）——
 * 侧栏是**每个项目一个容器**，`useCollapseAnim`（`lib/anim.ts`）把容器 `max-height`
 * 从 0 拉到 `scrollHeight` + 淡入。所以组合的子层也得有自己的容器，行就必须折成嵌套。
 *
 * ⚠️ 组件定义在**模块作用域**：放进 `DashLeftPanel` 的渲染函数里，每次重渲染都会换一个
 * 组件类型，`useCollapseAnim` 的 ref / 首帧标记跟着重置 —— 展开动画再也不播。
 *
 * 行的交互（选中 / 拖动 / 锁定 / 可视）由 `DashLeftPanel` 备好后经 `ctx` 传下来：
 * 这一层只管画与递归。
 */
export interface LayerRowCtx {
  selection: string[]
  dragId?: string | null
  /**
   * **只读**：只展示，不接任何手势（用户 2026-11-10："选中的时候，右边这些展示即可，
   * 不需要可以操作"）。这时行不是按钮（没有 `role` / `tabIndex` / 键盘）、
   * 组合那枚开合图标降级成静态图标、行末锁定 / 可视两枚根本不渲染。
   */
  readOnly?: boolean
  onPointerDown?: (e: React.PointerEvent, id: string) => void
  onSelect?: (n: PageNode) => void
  onToggle?: (id: string) => void
  onToggleLock?: (id: string) => void
  onToggleHidden?: (id: string) => void
}

/** 整棵树（顶层若干分支）。 */
export function LayerTree({ branches, ctx }: { branches: LayerBranch[]; ctx: LayerRowCtx }) {
  return (
    <>
      {branches.map((b) => (
        <LayerBranchView key={b.node.id} branch={b} ctx={ctx} />
      ))}
    </>
  )
}

/** 一个分支：一行 + （组合的）子层容器。 */
function LayerBranchView({ branch, ctx }: { branch: LayerBranch; ctx: LayerRowCtx }) {
  const { node: n, depth, hasChildren, count, expanded } = branch
  const label = nodeLabel(n)
  const readOnly = ctx.readOnly === true
  // 高亮**只认选中集本身**：选中组合就只亮组合那一行，不把下属一起点亮
  // （用户 2026-10-13："选中组合就高亮组合就好了，不用把他下属的都选中"）。
  // **只读那一份不高度**：它列的就是"选中了哪几枚"，逐行再铺一遍选中底（与 hover 同一身蓝）
  // 只是噪音（用户 2026-11-10："这个多选的展示，不要用 hover 的样式展示"）。
  const selected = !readOnly && ctx.selection.includes(n.id)
  return (
    <div className="layer-branch">
      <div
        className={`layer-row${selected ? ' selected' : ''}${n.locked ? ' is-locked' : ''}${
          n.hidden ? ' hidden-node' : ''
        }${ctx.dragId === n.id ? ' is-dragging' : ''}${n.kind === 'group' ? ' is-group' : ''}${
          readOnly ? ' is-static' : ''
        }`}
        data-layer={n.id}
        data-group={n.kind === 'group' ? 'true' : undefined}
        /* 只读行**不是按钮**：不给 role / tabIndex / 键盘，只留文字与图标 */
        role={readOnly ? undefined : 'button'}
        tabIndex={readOnly ? undefined : 0}
        aria-label={readOnly ? undefined : `选择 ${label}`}
        /* 缩进：4 + depth×24（正好一个图标槽，与左侧栏的两级一样）。 */
        style={{ paddingLeft: 4 + depth * 24 }}
        aria-expanded={readOnly || n.kind !== 'group' ? undefined : expanded}
        onPointerDown={readOnly ? undefined : (e) => ctx.onPointerDown?.(e, n.id)}
        onKeyDown={
          readOnly
            ? undefined
            : (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  ctx.onSelect?.(n)
                }
              }
        }
      >
        {/* 组合那一枚图标**自己就是开关**（用户 2026-11-09："前面的箭头不要了，
           直接改成点 icon 收起、展开"）；**收起用 layout-list、展开用 layout-grid**（2026-11-09 对换过一次）。
           其余行还是自己的类型图标，占同一个 24 的槽（名字那一列才对得齐）。 */}
        {n.kind === 'group' ? (
          readOnly ? (
            /* 只读：开合没有意义（这一份只是"选中了哪几枚"），画成静态图标 */
            <span className="layer-glyph" aria-hidden="true">
              <DbIcon name={expanded ? 'layout-grid' : 'layout-list'} />
            </span>
          ) : (
            <button
              type="button"
              className="layer-toggle"
              data-open={expanded ? 'true' : undefined}
              data-tooltip={expanded ? '收起' : '展开'}
              aria-label={`${expanded ? '收起' : '展开'} ${label}`}
              aria-expanded={expanded}
              disabled={!hasChildren}
              /* 按下就拦：别把这一下当成"选行 / 起拖" */
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                ctx.onToggle?.(n.id)
              }}
            >
              {/* 两态对换（用户 2026-11-09）：**收起 = list、展开 = grid** */}
              <DbIcon name={expanded ? 'layout-grid' : 'layout-list'} />
            </button>
          )
        ) : (
          <span className="layer-glyph" aria-hidden="true">
            <DbIcon name={nodeIcon(n)} />
          </span>
        )}
        <span className="name">{label}</span>
        {/* 组合：靠右显示**直接**子层数量 —— 写成「N 个组件」，
            样式与侧栏那句「18 天前」同一档（用户 2026-11-09） */}
        {n.kind === 'group' && (
          <span className="layer-count" aria-label={`${count} 个组件`}>
            {count} 个组件
          </span>
        )}
        {/* 行右侧那两枚：**锁定 / 可视**（用户 2026-10-13："图层右侧的两个按钮，
            换成锁定和可视"）。层级调整改由拖动承担，所以这里不再有上移/下移。 */}
        {!readOnly && (
          <div className="layer-actions">
            <IconButton
              unstyled
              hideTitle
              label={`${n.locked ? '解锁' : '锁定'} ${label}`}
              className={`icon-button${n.locked ? ' active' : ''}`}
              data-tooltip={n.locked ? '解锁' : '锁定'}
              aria-pressed={n.locked}
              onClick={(e) => {
                e.stopPropagation()
                ctx.onToggleLock?.(n.id)
              }}
            >
              <DbIcon name={n.locked ? 'unlock' : 'lock'} />
            </IconButton>
            <IconButton
              unstyled
              hideTitle
              label={`${n.hidden ? '显示' : '隐藏'} ${label}`}
              className={`icon-button${n.hidden ? ' active' : ''}`}
              data-tooltip={n.hidden ? '显示' : '隐藏'}
              aria-pressed={n.hidden}
              onClick={(e) => {
                e.stopPropagation()
                ctx.onToggleHidden?.(n.id)
              }}
            >
              <DbIcon name={n.hidden ? 'eyeoff' : 'eye'} />
            </IconButton>
          </div>
        )}
      </div>

      {/* 组合的子层：容器高度走**侧栏同一套** WAAPI（`useCollapseAnim`），收起时
          `max-height: 0` + 透明，内容不卸载（再展开才能从 0 长出来）。
          `hasChildren` 认的是"有没有下属"，不是"这一帧有没有画出来"——搜索把子层全过滤掉时
          也仍然挂这个容器，否则下一次展开就成了"首帧直接出现"，没有动画。 */}
      {hasChildren && <LayerChildren open={expanded} branches={branch.children} ctx={ctx} />}
    </div>
  )
}

/**
 * 组合的子层容器 —— 与侧栏 `.ws-tree-pages` 逐条对齐（同一段动画、同一个 3px 节奏）。
 *
 * 收起时**保留上一次画出来的子层**：`layerRows` 收起只出一行（它的契约，搜索 / 计数都靠它），
 * 但容器要从 `scrollHeight` 收到 0，DOM 里得有东西可收；空着收就是"啪一下没了"。
 * 侧栏那边内容本来就一直挂着（`.ws-tree-pages` 只改高度），行为因此一致。
 * 展开那一帧渲染的是**新的** `branches`，量到的高度也是最新的。
 */
function LayerChildren({
  open,
  branches,
  ctx,
}: {
  open: boolean
  branches: LayerBranch[]
  ctx: LayerRowCtx
}) {
  const ref = useCollapseAnim(open)
  const kept = useRef(branches)
  if (branches.length > 0) kept.current = branches
  const shown = open ? branches : kept.current
  return (
    <div className="layer-children" data-open={open} ref={ref}>
      <div className="layer-children__inner">
        {shown.map((b) => (
          <LayerBranchView key={b.node.id} branch={b} ctx={ctx} />
        ))}
      </div>
    </div>
  )
}
