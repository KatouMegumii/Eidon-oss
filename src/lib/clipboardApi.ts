import { invoke } from './invoke'

/**
 * 写系统剪贴板。
 *
 * WKWebView 的自定义 scheme 下 `navigator.clipboard` 不可用，所以优先走 Tauri
 * clipboard 插件；调用方仍可自行 catch 后回退到浏览器实现。命令只在这一层出现，
 * 业务代码不直接调 `invoke`（`ipcBoundary.test.ts` 钉住）。
 */
export function writeClipboardText(text: string): Promise<void> {
  return invoke('plugin:clipboard-manager|write_text', { value: text })
}
