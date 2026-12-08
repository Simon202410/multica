/**
 * Cross-screen channel between the chat tab (`(tabs)/chat.tsx`) and the
 * `chat-agent-picker` formSheet route. The sheet can't push its pick back up
 * the React tree (different routes), so it writes a one-shot request here
 * and the chat tab consumes it.
 *
 * Same pattern as `chat-session-picker-store`:
 *
 *   - `activeAgentId` — mirrored from the chat tab so the sheet can render
 *     the current selection's check mark.
 *   - `selectRequest` — the agent id the user picked; the chat tab applies it
 *     then `consume()`s, so a soft navigation back doesn't re-fire it.
 *
 * Workspace lifecycle: reset on workspace change from the workspace
 * `_layout.tsx`, the only caller of the reset hook.
 */
import { useEffect, useRef } from "react";
import { create } from "zustand";

interface ChatAgentPickerState {
  activeAgentId: string | null;
  setActiveAgentId: (id: string | null) => void;
  selectRequest: { id: string; nonce: number } | null;
  requestSelect: (id: string) => void;
  consumeSelect: () => void;
  reset: () => void;
}

const INITIAL = {
  activeAgentId: null,
  selectRequest: null,
} as const;

export const useChatAgentPickerStore = create<ChatAgentPickerState>(
  (set, get) => ({
    ...INITIAL,
    setActiveAgentId: (id) => set({ activeAgentId: id }),
    requestSelect: (id) =>
      set({
        selectRequest: {
          id,
          nonce: (get().selectRequest?.nonce ?? 0) + 1,
        },
      }),
    consumeSelect: () => set({ selectRequest: null }),
    reset: () => set({ ...INITIAL }),
  }),
);

/**
 * Clears the agent picker store when the active workspace changes. Mounted
 * once from the workspace `_layout.tsx`; the ref gate keeps the first mount
 * (and the cold-start `null → uuid` transition) from resetting anything.
 */
export function useChatAgentPickerResetOnWorkspaceChange(
  wsId: string | null,
) {
  const previous = useRef(wsId);
  useEffect(() => {
    if (previous.current !== wsId) {
      previous.current = wsId;
      useChatAgentPickerStore.getState().reset();
    }
  }, [wsId]);
}
