/**
 * 轨迹里 kind 的名字与图标（账本行、检查器共用一份）。
 *
 * 图标按语义挑 lucide 的等价路径，**只在窄容器（≤620px）露出来** —— 宽的时候只有文字标签
 * （轨迹设计稿的 `kindIcon` 就是这一档）。
 */
import type { TrajectoryRecord } from '../../lib/ai/trajectoryView'

export const KIND_LABEL: Record<TrajectoryRecord['kind'], string> = {
  user: '用户',
  assistant: '助手',
  tool: '工具',
}

export const KIND_ICON: Record<TrajectoryRecord['kind'], string> = {
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0',
  assistant: 'M5 19h10a2 2 0 0 0 2-2v-5a6 6 0 1 0-12 0v5a2 2 0 0 0 2 2Zm4-16v2m6-2v2M5 9h2m10 0h2',
  tool: 'M14.7 6.3a4 4 0 1 0-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 0 0 5.4-5.4l-2.3 2.3-2-2 2.3-2.3Z',
}
