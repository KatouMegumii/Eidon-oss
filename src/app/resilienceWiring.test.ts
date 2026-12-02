import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 韧性件的**接线**守卫（2026-10-29，交付计划 ③）。
 *
 * 组件测试发现不了"建了但没接"：`ErrorBoundary.test.tsx` 自己 new 一个边界，
 * 焦点陷阱的单测自己搭一个弹窗 —— 它们全绿也可能整个应用**一处都没接**。
 * 这条守卫读真实源码，钉住四个接线点：
 *
 * 1. 外壳内容区包了 `route` 边界，且 `key={location.pathname}`（切页自动复位，
 *    否则报错后一直停在同一块里，用户只能重启）；
 * 2. 最外层有 `app` 兜底（外壳自己挂了才轮到它）；
 * 3. `Modal` 走 `DialogLayer`，且没把 Base UI 的模态焦点关掉（2026-11-04 以前是 `useFocusTrap`）；
 * 4. `Popover` / `Select` 走 `AnchoredLayer`，且没把 Base UI 的焦点归还关掉（非模态浮层不设陷阱，
 *    但关掉要还焦点；2026-11-03 以前是 `useRestoreFocusOnClose`）。行为本身由
 *    `Popover.test.tsx`「关闭时归还焦点」钉住，这里钉"共享浮层都走那一层"。
 *
 * 反向验证：删掉任意一处接线 → 这条红。
 */

const ROOT = process.cwd()
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

describe('韧性件接线', () => {
  it('内容区有 route 边界：换页不重挂子树，出错仍随路由复位', () => {
    const shell = read('src/components/layout/AppShell.tsx')
    expect(shell, '外壳没接 route 边界').toMatch(/<ErrorBoundary\s+scope="route"/)
    // 换页（只换 page id）不算换路由：key 用 routeIdentity，否则整棵路由子树重挂、
    // 对话栏的滚动 / 展开状态全丢、四栏入场动画还会重播（用户 2026-11-16）。
    expect(shell, '边界的 key 必须按 routeIdentity，不能是完整 pathname').toMatch(
      /key=\{routeIdentity\(location\.pathname\)\}/,
    )
    // 出错状态仍按完整 pathname 放掉：换一页就能重试，但不重建子树。
    expect(shell).toMatch(/resetKey=\{location\.pathname\}/)
    expect(read('src/components/states/ErrorBoundary.tsx')).toMatch(
      /prev\.resetKey !== this\.props\.resetKey/,
    )
    // 边界必须在 Suspense 外面：懒加载失败也要能接住
    expect(shell.indexOf('<ErrorBoundary')).toBeLessThan(shell.indexOf('<Suspense'))
  })

  it('最外层有 app 兜底', () => {
    expect(read('src/app/App.tsx')).toMatch(/<ErrorBoundary\s+scope="app"/)
  })

  it('模态真的圈住焦点：Modal 走 DialogLayer，DialogLayer 不关 Base UI 的模态焦点', () => {
    // 2026-11-04 起焦点陷阱由 Base UI Dialog 管（原来是 hooks/useFocusTrap）。它默认就圈住 Tab、
    // 关掉回到打开前；写 `modal`（false / "trap-focus"）或改 `finalFocus` 都算改了口径
    const modal = read('src/components/modals/Modal.tsx')
    expect(modal.match(/<DialogLayer\b/g)?.length, 'Modal 的两种形态都要走 DialogLayer').toBe(2)
    const layer = read('src/components/modals/DialogLayer.tsx')
    expect(layer).toMatch(/<Dialog\.Popup\b/)
    expect(layer).not.toMatch(/(?<![\w-])modal=/)
    expect(layer).not.toMatch(/finalFocus=/)
    // 焦点给卡本身（不是第一枚按钮）：不写 initialFocus 会落到 ✕ 上
    expect(layer).toMatch(/initialFocus=\{popupRef\}/)
  })

  it('Popover / Select 在关闭时归还焦点', () => {
    expect(read('src/components/controls/Popover.tsx')).toMatch(/<AnchoredLayer\b/)
    expect(read('src/components/controls/Select.tsx')).toMatch(/<AnchoredLayer\b/)
    // `finalFocus` 不写 = Base UI 默认归还；写成 false / 别的目标都算改了口径，先改这里的说明
    expect(read('src/components/controls/AnchoredLayer.tsx')).not.toMatch(/finalFocus=/)
  })
})
