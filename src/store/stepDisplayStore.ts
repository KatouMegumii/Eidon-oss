/**
 * 「工作步骤展示」偏好（四档 + 收起时机）。
 *
 * 跟 `conversationWidth` 一样是**本机偏好**，不进库：它只影响"过程行怎么摆"，
 * 不改会话内容。读写都走 `stepDisplay` 里的纯函数，坏值回落默认档。
 */
import { create } from 'zustand'
import {
  policyFor,
  readStepDisplay,
  writeStepDisplay,
  type CollapseTiming,
  type StepDisplayMode,
  type StepDisplayPreference,
} from '../lib/ai/stepDisplay'

interface StepDisplayStore extends StepDisplayPreference {
  setMode: (mode: StepDisplayMode) => void
  setTiming: (timing: CollapseTiming) => void
}

const initial = readStepDisplay()

export const useStepDisplayStore = create<StepDisplayStore>((set, get) => ({
  mode: initial.mode,
  timing: initial.timing,
  setMode: (mode) => {
    if (get().mode === mode) return
    set({ mode })
    writeStepDisplay({ mode, timing: get().timing })
  },
  setTiming: (timing) => {
    if (get().timing === timing) return
    set({ timing })
    writeStepDisplay({ mode: get().mode, timing })
  },
}))

/** 当前策略（订阅模式与时机，两者任一变化都重算）。 */
export function useStepDisplayPolicy() {
  const mode = useStepDisplayStore((state) => state.mode)
  const timing = useStepDisplayStore((state) => state.timing)
  return policyFor(mode, timing)
}
