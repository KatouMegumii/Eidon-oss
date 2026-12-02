/**
 * 一条 query 在界面上是"加载中 / 出错 / 有数据"里的哪一种（服务端数据第 5 步，2026-11-04）。
 *
 * 跟原来各处手写的 `loading / error` 一个口径：
 * - **加载中** = 还没有数据，且正在读（或还没开始读）。读失败后重试期间也算加载中，不挂着上次的错误
 *  （原来每次读之前都先清错误）；
 * - **出错** = 读失败了、且没在重读。已经有数据时后台重读不闪"加载中"，数据照常显示。
 */
export function queryView(
  q: { data: unknown; error: unknown; isFetching: boolean },
  describe: (err: unknown) => string,
): { loading: boolean; error: string | null } {
  const loading = q.data === undefined && (q.isFetching || !q.error)
  return { loading, error: q.error && !loading && !q.isFetching ? describe(q.error) : null }
}
