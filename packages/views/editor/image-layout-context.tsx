"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useIssueImageLayoutStore, type IssueImageLayout } from "@multica/core/issues/stores";

export type ImageLayout = IssueImageLayout;

interface ImageLayoutContextValue {
  enabled: boolean;
  layout: ImageLayout;
  setLayout: (layout: ImageLayout) => void;
}

const ImageLayoutContext = createContext<ImageLayoutContextValue>({
  enabled: false,
  layout: "list",
  setLayout: () => {},
});

/**
 * Shares the user's image presentation choice across every issue detail. The
 * wrapper uses `display: contents`, so it does not add a visual container.
 */
export function ImageLayoutProvider({
  children,
  enabled = true,
}: {
  children: ReactNode;
  enabled?: boolean;
}) {
  const layout = useIssueImageLayoutStore((state) => state.layout);
  const setLayout = useIssueImageLayoutStore((state) => state.setLayout);
  const value = useMemo(
    () => ({ enabled, layout, setLayout }),
    [enabled, layout, setLayout],
  );

  return (
    <ImageLayoutContext.Provider value={value}>
      <div
        data-image-layout={enabled ? layout : undefined}
        style={{ display: "contents" }}
      >
        {children}
      </div>
    </ImageLayoutContext.Provider>
  );
}

export function useImageLayout(): ImageLayoutContextValue {
  return useContext(ImageLayoutContext);
}
