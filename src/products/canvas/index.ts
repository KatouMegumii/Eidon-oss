/**
 * 页面编辑器（仪表盘工作台 + 画布）。
 *
 * 公共面只有页面本体：路由懒加载它；外壳通过 `usePageActions` 注入顶栏动作。
 * 工具栏 / 左栏 / 右栏 / 画布 / 小地图 / 右键菜单只在本功能内互相引用。
 *
 * 几何与状态在 `lib/pageEditor/*`、`lib/pageLayoutApi`；项目的页面列表读 `hooks/useWorkspaceNav`；
 * `NumberField`（可拖动数字框）已归到 `components/controls`，因为取色盘也在用。
 */
export { default as PageEditorPage } from './PageEditorPage'
