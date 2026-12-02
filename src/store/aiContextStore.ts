/**
 * The one piece of view state that cannot be derived: **which DatasetVersion the
 * user is looking at**.
 *
 * The dataset detail page keeps its selection in component state, so from
 * outside it we would only see `latest_version_id` — and the agent would then
 * happily profile a different version than the one on screen. Silently working
 * on the wrong version is exactly the kind of thing that makes an agent
 * untrustworthy, so the page publishes its selection here.
 */
import { create } from 'zustand'

interface AiContextStore {
  /** The dataset detail page's current version, with the dataset it belongs to. */
  focused: { datasetId: string; versionId: string } | null
  setFocusedVersion: (datasetId: string, versionId: string | null) => void
}

export const useAiContextStore = create<AiContextStore>((set) => ({
  focused: null,
  setFocusedVersion: (datasetId, versionId) =>
    set({ focused: versionId ? { datasetId, versionId } : null }),
}))
