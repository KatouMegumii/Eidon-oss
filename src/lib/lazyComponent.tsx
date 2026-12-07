import { lazy, Suspense, type ComponentType } from 'react'

/**
 * 注册进 `lib/connectorRegistry` 的组件一律懒加载（OS-05）：注册发生在首帧之前，静态引入会把
 * 向导、设置页的行以及它们引用的浮层（Base UI）整串拖进首屏包（`pnpm size`）。内核与插件共用这一份；
 * 外面包一层自己的 `Suspense`，渲染方不用知道它是懒的。
 */
export function lazyComponent<P extends object>(
  load: () => Promise<ComponentType<P>>,
): ComponentType<P> {
  // `lazy` 的返回类型对泛型 props 推不出来（`PropsWithRef<P>`），这里只是把同一个组件类型交回去。
  const Lazy = lazy(async () => ({ default: await load() })) as unknown as ComponentType<P>
  return function LazyComponent(props: P) {
    return (
      <Suspense fallback={null}>
        <Lazy {...props} />
      </Suspense>
    )
  }
}
