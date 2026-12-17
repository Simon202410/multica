import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "../../platform/storage";

export type IssueImageLayout = "list" | "grid";

interface IssueImageLayoutState {
  layout: IssueImageLayout;
  setLayout: (layout: IssueImageLayout) => void;
}

/** The user's last image presentation choice, shared by every issue detail. */
export const useIssueImageLayoutStore = create<IssueImageLayoutState>()(
  persist(
    (set) => ({
      layout: "list",
      setLayout: (layout) => set({ layout }),
    }),
    {
      name: "multica_issue_image_layout",
      storage: createJSONStorage(() => defaultStorage),
    },
  ),
);
