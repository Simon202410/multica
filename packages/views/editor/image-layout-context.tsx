"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

export type ImageLayout = "list" | "grid";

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
 * Keeps the image presentation choice local to one rich-content surface. The
 * wrapper uses `display: contents`, so it does not add a visual container.
 */
export function ImageLayoutProvider({
  children,
  enabled = true,
}: {
  children: ReactNode;
  enabled?: boolean;
}) {
  const [layout, setLayout] = useState<ImageLayout>("list");
  const value = useMemo(
    () => ({ enabled, layout, setLayout }),
    [enabled, layout],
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
