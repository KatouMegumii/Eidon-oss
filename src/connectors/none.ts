/**
 * 公开版的连接器入口（OS-05）：什么都不注册。
 *
 * `@eidon/connectors` 指到这里，当且仅当 `connectors-internal/web` 不在、或设了 `EIDON_PUBLIC=1`
 * （`vite.config.ts` / `vitest.config.ts` 的 `connectorsEntry`）。内部版的同名入口在那个目录里，
 * 签名必须与这里一致。
 */
export function registerConnectors(): void {}
