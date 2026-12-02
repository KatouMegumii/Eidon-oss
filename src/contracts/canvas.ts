/**
 * 画布 ↔ 外部的类型契约（2026-10-23 Release 1.3）。
 *
 * 这里只放**类型**，不放运行时：画布产品不 import `lib/ai`，AI 也不 import 画布内部。
 *
 * `CanvasChange` 是 AI 预览/改动在画布上高亮的数据形状；它原来长在
 * `lib/ai/canvasPatch` 里，导致 `products/canvas` 为了一个字段去依赖 AI 域。
 * 现在由本文件拥有。
 *
 * `CanvasHandle` 是"非组件代码操作当前画布"的窄接口，`lib/bridges` 的 `PageBridge`
 * 继承它并补上 pageId / projectId；agent 工具只认这个窄面，不认画布组件。
 */
import type { PageLayout, PageNode, PageSettings } from '../lib/pageLayoutApi'

/**
 * 一次改动会在画布上动到的一枚组件 —— 高亮预览的数据源。
 *
 * 是**预览**：真正落地还要过 `normalizeGroups`（组合矩形会重算），所以矩形可能与
 * 最终结果差几个像素。预览的用途是"让人看懂要改哪儿"，不是像素级契约。
 */
export interface CanvasChange {
  id: string
  kind: 'add' | 'update' | 'remove'
  rect: { x: number; y: number; w: number; h: number }
  label: string
}

/**
 * 当前打开的画布暴露给非组件代码的窄接口。
 *
 * 只有打开着页面编辑器时才有人登记（`lib/bridges`）；没人登记时调用方必须如实失败，
 * 不能假装改动已经落到画布上。
 */
export interface CanvasHandle {
  /** 当前布局（从编辑器的 ref 读，保证不是旧闭包）。 */
  getLayout: () => PageLayout
  /** 当前选中的组件 id（按选中顺序）。空数组 = 没选。 */
  getSelection: () => string[]
  /** 「对齐参考」开关：选区包围盒 / 整个画布。 */
  getAlignTarget: () => 'selection' | 'canvas'
  /**
   * 通过编辑器的 `commitEdit` 写回，落进同一条撤销栈。
   *
   * `settings` 是**整页设置**的可选补丁（尺寸 / 背景 / 网格 / 页边距……）：页面设置跟
   * 组件改动本来就是同一步撤销，分成两个入口只会出现"撤了一半"。传了它就跟节点一起
   * 进同一次快照。
   */
  applyNodes: (next: PageNode[], settings?: Partial<PageSettings>) => void
  /** 预览 AI 正要改的组件（`null` = 收起）。 */
  setPreview: (changes: CanvasChange[] | null) => void
  /** 在画布里定位一个组件：选中并滚到视区中间。 */
  locate: (nodeId: string) => void
}
