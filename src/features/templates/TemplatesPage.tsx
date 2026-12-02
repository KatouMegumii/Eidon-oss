import { LayoutTemplate } from 'lucide-react'
import { EmptyState } from '../../components/states/EmptyState'

/**
 * Templates — global placeholder page (honest Feature Gate).
 * The template marketplace / gallery will land in a later step; until then
 * this page states the capability is planned without faking any content.
 */
export default function TemplatesPage() {
  return (
    <>
      {/* Context title lives in the topbar (模板) — no duplicate h1 here
          (design doc §9). */}
      <EmptyState
        title="模板中心"
        description="模板功能将在后续步骤开放（模板市场与一键套用）。当前页面仅作入口占位，不会伪造模板内容。"
        icon={<LayoutTemplate size={24} strokeWidth={1.4} />}
      />
    </>
  )
}
