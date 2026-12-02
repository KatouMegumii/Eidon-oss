/**
 * 设置 → 工作步骤展示（照 DSH 的 `TranscriptViewRow`）。
 *
 * 两行：详细程度（四档）+ 收起时机。**说明只写当前选中那一档** —— 把四个档位的
 * 解释都铺在下面是把同一件事说四遍（AGENTS 的"少写文字"）。
 */
import {
  COLLAPSE_TIMINGS,
  STEP_DISPLAY_MODES,
  type CollapseTiming,
  type StepDisplayMode,
} from '../../../lib/ai/stepDisplay'
import { useStepDisplayStore } from '../../../store/stepDisplayStore'
import { Select } from '../../../components/controls/Select'

export function StepDisplayPanel() {
  const mode = useStepDisplayStore((state) => state.mode)
  const timing = useStepDisplayStore((state) => state.timing)
  const setMode = useStepDisplayStore((state) => state.setMode)
  const setTiming = useStepDisplayStore((state) => state.setTiming)

  const currentMode = STEP_DISPLAY_MODES.find((item) => item.id === mode)
  const currentTiming = COLLAPSE_TIMINGS.find((item) => item.id === timing)

  return (
    <section className="ap-section">
      <div className="ap-section-head">
        <span className="ap-section-title">工作步骤展示</span>
        <p className="ap-section-desc">对话里思考与工具调用的展示方式。</p>
      </div>
      <div className="ap-rows">
        <div className="ap-row">
          <div className="ap-row__labels">
            <span className="ap-row__label">详细程度</span>
            <span className="ap-row__desc">{currentMode?.desc ?? ''}</span>
          </div>
          <Select
            className="ap-select"
            value={mode}
            options={STEP_DISPLAY_MODES.map((item) => ({ value: item.id, label: item.label }))}
            onChange={(value) => setMode(value as StepDisplayMode)}
            ariaLabel="工作步骤详细程度"
          />
        </div>

        <div className="ap-row">
          <div className="ap-row__labels">
            <span className="ap-row__label">收起时机</span>
            <span className="ap-row__desc">{currentTiming?.desc ?? ''}</span>
          </div>
          <Select
            className="ap-select"
            value={timing}
            options={COLLAPSE_TIMINGS.map((item) => ({ value: item.id, label: item.label }))}
            onChange={(value) => setTiming(value as CollapseTiming)}
            ariaLabel="过程收起时机"
          />
        </div>
      </div>
    </section>
  )
}
