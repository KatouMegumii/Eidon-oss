/**
 * 元素所在的**产品根**：往上最近的 `[data-product]`（画布工作台 / AI 助手的根节点），不在产品里就是 body。
 *
 * 产品的样式与变量（`--ink` / `--dash-surface` …）都挂在这个根上，浮层要吃到它们就得挂进来；
 * 共享组件只认 `data-product` 这个属性，不认 `.dash` 这类产品自己的类名。
 */
export function productRootOf(el: Element | null | undefined): HTMLElement {
  return el?.closest<HTMLElement>('[data-product]') ?? document.body
}
