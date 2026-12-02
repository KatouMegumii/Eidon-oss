/**
 * 把**原生窗口**的外观跟着应用主题走（2026-11-17）。
 *
 * 为什么需要：macOS 那条 1px 窗口描边（以及交通灯、标题栏底色）由 **NSWindow 的
 * appearance** 决定，而不是由我们页面的 `data-theme` 决定。系统是深色外观、应用选了
 * 浅色时，窗口就是"白内容 + 黑描边"——用户看到的就是"app 外框一直有一条黑边"。
 *
 * `null` = **交还给系统**（「跟随系统」必须传这个）：一旦我们强制过 appearance，
 * WebView 的 `prefers-color-scheme` 也跟着变成强制值；只有把它置回 nil，
 * 媒体查询才会重新反映系统的真实设置。
 *
 * 浏览器（vite dev / e2e）里没有 `__TAURI_INTERNALS__`：直接跳过，动态 import 也保证
 * 那段代码不会被打进只是预览用的构建里。
 */
export async function syncNativeTheme(theme: 'light' | 'dark' | null): Promise<void> {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return
  const { getCurrentWindow } = await import('@tauri-apps/api/window')
  await getCurrentWindow().setTheme(theme)
}
