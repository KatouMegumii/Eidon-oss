import { invoke } from './invoke'

/**
 * 页面（Page）API —— 项目下的一张画布。
 *
 * 这一版只做**空白页面**：建 / 列 / 改名 / 删。页面上的内容（分析组件）属于后面的
 * 切片，落到 `canvas_nodes` 并与页面 id 挂钩，所以这里现在没有任何"版面"参数——
 * 一个还没有写入方的字段只会让调用方以为"已经支持组件了"。
 *
 * 名字不传 / 传空串 = 由后端按「未命名页面 N」自动编号（**最小空号**：删掉 1 之后
 * 再建还是 1，与 SQL 标签页的未命名编号同一套语义）。
 */
export interface CanvasPage {
  id: string
  project_id: string
  name: string
  created_at: string
  updated_at: string
}

export const pageApi = {
  /** 新建页面。`name` 省略 = 自动编号。 */
  create: (projectId: string, name?: string): Promise<CanvasPage> =>
    invoke<CanvasPage>('create_page', {
      args: { project_id: projectId, name: name && name.trim() ? name.trim() : null },
    }),

  /** 项目下的页面，按创建顺序（页面在侧栏里不该因为"刚编辑过"而跳位置）。 */
  list: (projectId: string): Promise<CanvasPage[]> =>
    invoke<CanvasPage[]>('list_pages', { project_id: projectId }),

  /** 改名（前后空白会被去掉；空名与超长名由后端拒绝）。 */
  rename: (id: string, name: string): Promise<CanvasPage> =>
    invoke<CanvasPage>('rename_page', { args: { id, name } }),

  /** 删页面。分析是项目级资产，删页面不动它。 */
  remove: (id: string): Promise<void> => invoke<void>('delete_page', { id }),

  /**
   * 在系统文件管理器里显示这一页的**文件**（P2 起一页 = 一个
   * `projects/<项目>/pages/*.page.json`，不再是那个共享的库文件）。
   */
  reveal: (id: string): Promise<boolean> => invoke<boolean>('page_reveal', { page_id: id }),
}
