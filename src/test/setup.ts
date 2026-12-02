import '@testing-library/jest-dom'
import { configure } from '@testing-library/react'

/**
 * `findBy*` / `waitFor` 的轮询上限（默认 1000ms）—— 它**不受** vitest 的 `testTimeout` 管。
 *
 * 为什么需要这一条（2026-11-10 量的）：外壳里的 `Menu` / 确认卡是 `lazy(() => import(...))`
 * 进来的，全量并行跑（251 个文件、jsdom）时那一片 chunk 解析会超过 1s，于是偶发
 * "Unable to find role=menuitem" / 文案还没渲染。同一份代码 A/B 过：给 3s 连跑两遍全绿，
 * 退回 1s 两遍都红（每次还不是同一个文件）—— 不是某个用例写错，是槽位太紧。
 * 真没渲染的用例照样会红，只是不再把"排到队"当成失败。
 */
configure({ asyncUtilTimeout: 3000 })

// jsdom does not implement matchMedia — provide a minimal polyfill so the
// theme provider can read and subscribe to prefers-color-scheme.
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }),
})

// jsdom has no Web Animations API — the app's JS-driven animations
// (src/lib/anim.ts) call element.animate(). Provide a no-op so tests render.
if (!Element.prototype.animate) {
  Element.prototype.animate = function () {
    return {
      cancel: () => {},
      finish: () => {},
      pause: () => {},
      play: () => {},
      reverse: () => {},
      commitStyles: () => {},
      onfinish: null,
      finished: Promise.resolve(),
    }
  } as unknown as Element['animate']
}

// jsdom has no ResizeObserver — the credentials page (and the card thumb it
// measures) subscribes to it. A no-op is enough: nothing in a test depends on
// a resize actually firing.
if (!('ResizeObserver' in globalThis)) {
  ;(globalThis as unknown as Record<string, unknown>)['ResizeObserver'] = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
}

// jsdom 没有 PointerEvent，于是 fireEvent.pointerMove(...) 造出来的是普通 Event
// （clientX/clientY 全都丢了）——画布上那些"按指针算坐标"的交互就测不动。
// 用 MouseEvent 顶上：指针事件与鼠标事件在 jsdom 这一层能拿到的东西正好一样。
if (!('PointerEvent' in window)) {
  ;(window as unknown as Record<string, unknown>)['PointerEvent'] = MouseEvent
}
