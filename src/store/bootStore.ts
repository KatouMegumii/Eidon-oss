import { create } from 'zustand'

export interface BootStage {
  id: string
  label: string
}

interface BootStore {
  /** In-flight startup stages, oldest first. The UI shows the first entry. */
  active: BootStage[]
  /** Register a stage (or refresh its label if it is already running). */
  begin: (id: string, label: string) => void
  /** Mark a stage finished — success and failure both just stop the indicator. */
  settle: (id: string) => void
}

/**
 * Startup-stage tracker.
 *
 * The shell previously showed a misleading "未登录" while the connection store
 * was still loading; this gives the UI something truthful to say instead, without
 * turning startup into a blocking splash screen.
 */
export const useBootStore = create<BootStore>((set) => ({
  active: [],
  begin: (id, label) =>
    set((s) =>
      s.active.some((x) => x.id === id)
        ? { active: s.active.map((x) => (x.id === id ? { id, label } : x)) }
        : { active: [...s.active, { id, label }] },
    ),
  settle: (id) => set((s) => ({ active: s.active.filter((x) => x.id !== id) })),
}))

/**
 * Run one startup step while reporting it as a boot stage.
 *
 * The stage is always cleared, including when `fn` throws — a stuck indicator is
 * worse than no indicator. Errors propagate to the caller as usual.
 */
export async function withBootStage<T>(
  id: string,
  label: string,
  fn: () => Promise<T>,
): Promise<T> {
  const { begin, settle } = useBootStore.getState()
  begin(id, label)
  try {
    return await fn()
  } finally {
    settle(id)
  }
}
