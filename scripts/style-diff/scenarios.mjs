/**
 * 样式回归要走的状态（`pnpm style:diff`）。
 *
 * 数据来自 `e2e/mocks`（d1 / p1 / pg1 这些 id 都是 mock 里的）。每个路由明暗各走一遍；
 * `CLICKS` 里的每一项是**重新打开该路由后**点一下的按钮（按 `aria-label` 或可见文字找），
 * 点完再采一次 —— 菜单、下拉、弹窗这类"点开才有"的样式就靠这里覆盖。
 * 写成数组就是**依次点**（每点一下等页面停稳）：画布 mock 里没有组件，右栏检查器要先「新增组件 › 文本」
 * 加一个、它被选中后才出来。按文字找会撞名的（检查器页签「数据」也是新增菜单里的一项）写成
 * `{ name, css }`，用选择器点、用 name 起状态名。对象步骤还可以带 `button: 'right'`（右键菜单）
 * 或 `hover: true`（只把鼠标停上去，不点；悬停说明这类状态靠它采）。
 *
 * 加新页面 / 新浮层时往这里加一行。**找不到的按钮会让整次运行失败**（两边都找不到 = 清单过期），
 * 否则"少采"和"没差异"在输出上没有区别。
 */
export const ROUTES = [
  '/datasets',
  '/datasets/d1',
  '/projects/p1',
  '/projects/p1/canvas/pg1',
  '/chat',
  '/chat/s1',
  '/tasks',
  '/templates',
  '/settings',
  '/settings/shortcuts/editor',
  '/settings/shortcuts/canvas',
  '/credentials',
]

const TAB = (t) => ({ name: `检查器·${t}`, css: `.dash .inspector-tabs button:text-is("${t}")` })
const HOVER = (label) => ({ name: `悬停·${label}`, css: `[data-tooltip="${label}"]`, hover: true })
const COL_HOVER = { name: '悬停·金额列头', css: '.col-identity__name:text-is("金额")', hover: true }

export const CLICKS = {
  '/datasets': [
    '新建数据集',
    // 侧栏底部的账户菜单（手写 role=menu）、侧栏顶上那枚的悬停说明
    { name: '账户菜单', css: '.ws-sidebar__user' },
    HOVER('收起侧边栏'),
  ],
  '/datasets/d1': [
    '使用情况',
    '删除',
    '更多选项',
    '添加筛选器',
    '添加排序',
    '每页行数',
    '统计信息',
    '数据摘要',
    '重新导入',
    'v1',
    // 预览表列头的手写浮层（mock 里的「金额」列）：⋯ 列操作 → 筛选 / 排序；列头 ⋯ 只在悬停时出来
    [COL_HOVER, '列操作 金额'],
    [
      COL_HOVER,
      '列操作 金额',
      { name: '添加筛选器', css: '.col-actions-menu button:has-text("筛选")' },
    ],
    [
      COL_HOVER,
      '列操作 金额',
      { name: '升序', css: '.col-actions-menu button:has-text("升序")' },
      '排序 金额',
    ],
    // 直方图的悬停提示（portal 到 body 的 role=tooltip）
    [{ name: '悬停·直方图', css: '.cp-hist', hover: true }],
  ],
  '/projects/p1': ['引用数据集', '新建页面', '取消引用 订单明细'],
  '/projects/p1/canvas/pg1': [
    '新增组件',
    '网格与视图',
    '画布尺寸',
    '缩放',
    '删除页面',
    '预览',
    // 右栏检查器：文本的三个页签（多行文本框 / 面板输入框 + 分段 / 面板 Select）、
    // 分隔线的样式页（数字框）、图片的数据页（导入按钮）
    ['新增组件', '文本'],
    ['新增组件', '文本', TAB('样式')],
    ['新增组件', '文本', TAB('交互')],
    ['新增组件', '横向分隔线', TAB('样式')],
    ['新增组件', '图片'],
    // 浮层套浮层：工具栏下拉里的原地 Select、取色盘；检查器里的原地 Select、取色盘
    ['画布尺寸', '尺寸预设'],
    ['画布尺寸', '画布颜色'],
    // 按文字找会先撞上同名的分区标题（点了等于收起分区），用选择器点触发器本身
    ['新增组件', '文本', { name: '对齐参考', css: '.dash button[aria-label="对齐参考"]' }],
    ['新增组件', '文本', TAB('样式'), '文字颜色'],
    // 右键菜单：空白处 / 组件上
    [{ name: '右键·画布', css: '.dash .stage-viewport', button: 'right' }],
    ['新增组件', '文本', { name: '右键·组件', css: '.dash [data-node]', button: 'right' }],
    // 悬停说明（CSS ::after）：顶栏、工具栏各一枚
    [HOVER('保存')],
    [HOVER('撤销 · ⌘Z')],
  ],
  '/chat': ['项目', '添加内容', '自主档位', '无可用模型', '配置 AI'],
  // mock 里那段一问一答：轮末用量浮层（共享 Popover）、上下文用量浮层、消息操作的悬停说明
  '/chat/s1': [
    { name: '用量', css: '.ai-msg__usage-pill' },
    { name: '上下文用量', css: '.ai-stats__trigger' },
    HOVER('重新生成'),
  ],
  '/settings': ['工作步骤详细程度', '过程收起时机', '浅色代码主题'],
}

export const THEMES = ['light', 'dark']

export const VIEWPORT = { width: 1280, height: 800 }
