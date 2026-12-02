import { Skeleton } from './Skeleton'
import { ConversationSkeletonFrame } from './ConversationSkeleton'

/**
 * 路由切片的骨架屏（2026-10-30；2026-11-03 加"按目标页形状"的变体）。
 *
 * 懒加载页面在下载那几十毫秒里原来落的是 `EidonLoader`（"加载中" + 三个点）——
 * 它跟启动 splash 长得一样，用户的感觉就是"怎么点了两遍加载动画"。
 * 换成一块**页面形状**的骨架：标题 + 摘要 + 几行内容。
 *
 * 但只有一套形状还不够（2026-11-03 用户："我点数据集，为什么先加载的是这个？
 * 不管刚开 app 还是切路由，都应该看到对的框架"）：路由 fallback 是**所有页面共用**的，
 * 而画布、数据集列表、数据集详情结构完全不同，一套长条套上去就是"闪一下不像的东西"。
 * 所以按**目标页的形状**给四种：
 *
 * - `list`（默认）：标题 + 几行文字 —— 项目概览这类内容页；
 * - `table`：表头 + 若干表格行 —— 数据集列表；
 * - `detail`：页头 + 三栏 —— 数据集详情（字段 / 预览 / 洞察）；
 * - `workbench`：三条横带 + 三栏 —— 页面编辑器（画布）；
 * - `conversation`：打开一段会话（2026-11-04）—— 直接画对话读历史时的那块骨架、同一个位置，
 *   代码下载完、`AgentWindow` 接着读历史时画面不跳（见 `ConversationSkeleton.tsx`）。
 *
 * 变体由路由决定（`lib/routeUtils.ts` 的 `skeletonVariantForRoute`），页面自己不许猜。
 */
export type PageSkeletonVariant = 'list' | 'table' | 'detail' | 'workbench' | 'conversation'

export function PageSkeleton({
  label = '加载中',
  variant = 'list',
}: {
  label?: string
  variant?: PageSkeletonVariant
}) {
  // 对话骨架自带 status 与说明文字（「载入历史…」），不再包一层
  if (variant === 'conversation') return <ConversationSkeletonFrame />
  return (
    <div className={`page-skeleton page-skeleton--${variant}`} role="status" aria-label={label}>
      {variant === 'list' && <ListShape />}
      {variant === 'table' && <TableShape />}
      {variant === 'detail' && <DetailShape />}
      {variant === 'workbench' && <WorkbenchShape />}
    </div>
  )
}

function ListShape() {
  return (
    <>
      <div className="page-skeleton__head" aria-hidden="true">
        <Skeleton className="skel-title" />
        <Skeleton className="skel-line" style={{ width: 180 }} />
      </div>
      <div className="page-skeleton__body" aria-hidden="true">
        {[0, 1, 2, 3, 4, 5].map((row) => (
          <Skeleton key={row} className="skel-line" style={{ width: `${88 - (row % 3) * 14}%` }} />
        ))}
      </div>
    </>
  )
}

/** 表格页：一行表头 + 若干行，列宽按真实表头递推（勾选 / 名称 / 来源 / 版本 / 字段 / 行 / 项目 / 时间）。 */
function TableShape() {
  return (
    <div className="page-skeleton__table" aria-hidden="true">
      <div className="page-skeleton__tr page-skeleton__tr--head">
        <Skeleton className="skel-check" />
        {[56, 40, 32, 36, 32, 48, 44].map((w, i) => (
          <Skeleton key={i} className="skel-cell" style={{ width: w }} />
        ))}
      </div>
      {[0, 1, 2, 3, 4, 5, 6].map((row) => (
        <div key={row} className="page-skeleton__tr">
          <Skeleton className="skel-check" />
          <Skeleton className="skel-cell" style={{ width: 132 + (row % 3) * 28 }} />
          <Skeleton className="skel-cell" style={{ width: 40 }} />
          <Skeleton className="skel-cell" style={{ width: 32 }} />
          <Skeleton className="skel-cell" style={{ width: 36 }} />
          <Skeleton className="skel-cell" style={{ width: 32 }} />
          <Skeleton className="skel-cell" style={{ width: 48 }} />
          <Skeleton className="skel-cell" style={{ width: 72 }} />
        </div>
      ))}
    </div>
  )
}

/** 详情页：一条页头 + 三栏（字段 / 预览 / 洞察）。 */
function DetailShape() {
  return (
    <>
      <div className="page-skeleton__head" aria-hidden="true">
        <Skeleton className="skel-title" />
        <Skeleton className="skel-chip" />
        <Skeleton className="skel-line" style={{ width: 120 }} />
      </div>
      <div className="page-skeleton__cols" aria-hidden="true">
        <Skeleton className="page-skeleton__col" />
        <Skeleton className="page-skeleton__col page-skeleton__col--grow" />
        <Skeleton className="page-skeleton__col" />
      </div>
    </>
  )
}

/** 工作台页：工具栏 46 + 三栏 + 状态栏 28（与真实画布同构，见 `.dash-page` 的网格轨道）。 */
function WorkbenchShape() {
  return (
    <div className="page-skeleton__wb" aria-hidden="true">
      <Skeleton className="page-skeleton__band" />
      <div className="page-skeleton__cols">
        <Skeleton className="page-skeleton__col page-skeleton__col--rail" />
        <Skeleton className="page-skeleton__col page-skeleton__col--grow" />
        <Skeleton className="page-skeleton__col page-skeleton__col--rail" />
      </div>
      <Skeleton className="page-skeleton__band page-skeleton__band--status" />
    </div>
  )
}
