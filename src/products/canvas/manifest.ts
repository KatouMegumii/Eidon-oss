/**
 * 画布产品清单（Release 2.1）。
 *
 * 产品只声明“我是谁、根节点挂什么、路由段是什么”；
 * 外壳与路由由 app 组装，产品自己不 import 外壳，也不 import 别的产品。
 */
export const canvasProduct = {
  id: 'canvas',
  title: '页面编辑器',
  dataProduct: 'canvas',
  path: 'canvas/:pageId',
} as const
