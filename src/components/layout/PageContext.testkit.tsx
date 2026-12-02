/** `PageContextSlot` 的测试组件（生产壳直接用 context 值，不需要这个槽）。 */
import { usePageContextNodeValue } from './usePageContext'

export function PageContextSlot() {
  const node = usePageContextNodeValue()
  return <>{node}</>
}
