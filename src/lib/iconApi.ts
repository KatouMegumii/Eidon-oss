/**
 * 连接与端点的图标（S3，后端 `services::icons`）。
 *
 * 图片由后端弹原生对话框选（前端指定不了本机路径），按文件头只收 PNG / JPEG / WebP、≤256 KB，
 * 先暂存；保存时 `set(…, { kind: 'image', staged })` 才挪成正式的。前端只拿 data URL。
 */
import { invoke } from './invoke'

export type IconTarget = 'connection' | 'endpoint'

/** 后端给的图标；`null` = 自动（按类型 / 地址认）。 */
export type IconView =
  | { kind: 'builtin'; key: string }
  | { kind: 'initial'; tone: number }
  | { kind: 'image'; data_url: string }

/** 要设的图标。 */
export type IconChoice =
  | { kind: 'auto' }
  | { kind: 'builtin'; key: string }
  | { kind: 'initial'; tone: number }
  | { kind: 'image'; staged: string }

export interface StagedImage {
  staged: string
  data_url: string
}

/** 首字母的颜色档数（与后端 `TONES` 一致）。 */
export const ICON_TONES = 6

export const iconApi = {
  /** 弹对话框选一张图片并暂存；取消 = `null`。 */
  pickImage: (): Promise<StagedImage | null> => invoke<StagedImage | null>('icon_pick_image'),

  set: (target: IconTarget, id: string, choice: IconChoice): Promise<IconView | null> =>
    invoke<IconView | null>('icon_set', { target, id, choice }),
}
