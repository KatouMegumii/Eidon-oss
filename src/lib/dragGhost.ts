/**
 * 「拖动时跟着指针走的虚影」（唯一一份，2026-11-06 收编）。
 *
 * 原来仓里有三套：数据集详情 `.dw-drag-ghost`（克隆节点 + fixed 层）、画布左栏
 * `.layer-ghost`（React 渲染的一条假行）、侧栏（只有半透明 + 插入线，没有虚影）。
 * 现在统一成这一个原语：**克隆被拖的元素**，挂进 body 下的一层 fixed 容器，
 * 指针移动时改 `left/top`。视觉只有一份（`.drag-ghost`，`styles/controls.css`）。
 *
 * 为什么克隆而不是让调用方传一个 React 节点：克隆拿到的就是"那一行长什么样"，
 * 三种列表的行结构各不相同，不需要每处再写一遍虚影的 JSX。
 */

/** 虚影层的标记属性（同屏只有一个，反复拖复用它，不反复挂节点）。 */
const LAYER_ATTR = 'data-drag-ghost-layer'

function layer(): HTMLElement {
  const existing = document.querySelector<HTMLElement>(`[${LAYER_ATTR}]`)
  if (existing) return existing
  const el = document.createElement('div')
  el.className = 'drag-ghost__layer'
  el.setAttribute(LAYER_ATTR, '')
  document.body.appendChild(el)
  return el
}

/**
 * 克隆体要不要**留在产品的作用域里**。
 *
 * 虚影挂进 body，但产品（画布）的样式表整份限定在 `.dash` 之下、连 token 也定义在 `.dash` 上。
 * 不带这一层，克隆出来的行就落在作用域外：图标回到默认尺寸、行也不是 flex —— 文字和图标叠成
 * 一团（用户 2026-11-09 的截图："拖动排序的残影这个是不对的"）。
 *
 * 而且**光有 `.dash` 不够**：那一行的度量写在 `.dash .left--pane .layer-row` 里，
 * `.left--pane` 也得是祖先（选择器要的是后代）。所以这里收的是**一条作用域链**，
 * 每段套一层壳 —— 克隆体于是正好落在"它原来待在哪儿"的那套选择器下面。
 */
export interface DragGhostOptions {
  /** 作用域链（空格分隔、从外到内，例如 `'dash left--pane'`）。不传就保持原样。 */
  scope?: string
}

export interface DragGhost {
  /** 跟着指针走（视口坐标）。 */
  move: (x: number, y: number) => void
  /** 收掉虚影（松手 / 取消都要调）。 */
  remove: () => void
}

/**
 * 为 `source` 造一个虚影。宽高取自源元素，位置取指针处 + 6px 偏移（不挡指针）。
 * 源元素自己要不要变淡由调用方决定（侧栏给源行加 `data-dragging`）。
 */
export function attachDragGhost(
  source: HTMLElement,
  x: number,
  y: number,
  options: DragGhostOptions = {},
): DragGhost {
  const rect = source.getBoundingClientRect()
  const ghost = source.cloneNode(true) as HTMLElement
  ghost.classList.add('drag-ghost')
  // 给它一个标记：它是**克隆体**，别被"查所有行"的代码算成一行（`data-reorder-id` 也去掉）。
  ghost.setAttribute('data-drag-ghost', '')
  ghost.removeAttribute('data-reorder-id')
  ghost.removeAttribute('data-menu-open')
  ghost.style.width = `${rect.width}px`
  ghost.style.height = `${rect.height}px`
  ghost.style.left = `${x}px`
  ghost.style.top = `${y}px`

  /**
   * 作用域壳：从外到内一层一个类名，**套在克隆体外面**（把类名写在克隆体自己身上没用 ——
   * `.dash .left--pane .layer-row` 要的是**祖先**）。壳不参与排版：里面的虚影仍是 `position: fixed`。
   */
  const hosts: HTMLElement[] = []
  let parent = layer()
  for (const cls of (options.scope ?? '').split(/\s+/).filter(Boolean)) {
    const host = document.createElement('div')
    host.className = cls
    parent.appendChild(host)
    hosts.push(host)
    parent = host
  }
  parent.appendChild(ghost)

  return {
    move: (nx, ny) => {
      ghost.style.left = `${nx}px`
      ghost.style.top = `${ny}px`
    },
    remove: () => {
      // 最外层一起摘掉（壳是这一趟拖出来的，别在 body 上留空壳）
      if (hosts[0]) hosts[0].remove()
      else ghost.remove()
    },
  }
}
