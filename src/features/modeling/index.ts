/**
 * 复合数据集（"建模"）：把多个数据集版本 Join / 计算成一个新数据集。
 *
 * 公共面目前只有向导本体 —— 它由数据集页与项目概览按需懒加载（弹窗）。
 * 内部的 Join 画布、字段编辑卡、片段对话框、输出字段面板只在本功能内互相引用。
 *
 * 域逻辑在 `lib/joinBuilder` / `lib/joinText` / `lib/compositeOutput` / `lib/fragmentSources`；
 * 运行与产物的状态在 `store/*`（任务中心也读）。
 */
export { CompositeDatasetWizard } from './CompositeDatasetWizard'
