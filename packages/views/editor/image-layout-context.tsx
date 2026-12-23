"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import {
  useIssueImageLayoutStore,
  type IssueImageLayout,
} from "@multica/core/issues/stores/issue-image-layout-store";

export type ImageLayout = IssueImageLayout;

export interface ImageLayoutContextValue {
  enabled: boolean;
  layout: ImageLayout;
  setLayout: (layout: ImageLayout) => void;
}

const ImageLayoutContext = createContext<ImageLayoutContextValue | null>(null);

const DISABLED_IMAGE_LAYOUT: ImageLayoutContextValue = {
  enabled: false,
  layout: "list",
  setLayout: () => {},
};

/**
 * Resolves the persisted global image presentation choice for a surface
 * without adding a wrapper DOM node. Callers attach `data-image-layout` to
 * their own root element and render children inside `<ImageLayoutScope>`.
 */
export function useImageLayoutController(enabled = true): ImageLayoutContextValue {
  const parent = useContext(ImageLayoutContext);
  const layout = useIssueImageLayoutStore((state) => state.layout);
  const setLayout = useIssueImageLayoutStore((state) => state.setLayout);
  const effectiveEnabled = parent ? parent.enabled && enabled : enabled;

  return useMemo(
    () => ({
      enabled: effectiveEnabled,
      layout: effectiveEnabled ? layout : "list",
      setLayout,
    }),
    [effectiveEnabled, layout, setLayout],
  );
}

export function ImageLayoutScope({
  value,
  children,
}: {
  value: ImageLayoutContextValue;
  children: ReactNode;
}) {
  return (
    <ImageLayoutContext.Provider value={value}>
      {children}
    </ImageLayoutContext.Provider>
  );
}

/**
 * Shares the user's image presentation choice across a subtree. The wrapper
 * uses `display: contents`, so it does not add a visual container.
 */
export function ImageLayoutProvider({
  children,
  enabled = true,
}: {
  children: ReactNode;
  enabled?: boolean;
}) {
  const value = useImageLayoutController(enabled);

  return (
    <ImageLayoutContext.Provider value={value}>
      <div
        data-image-layout={value.enabled ? value.layout : undefined}
        style={{ display: "contents" }}
      >
        {children}
      </div>
    </ImageLayoutContext.Provider>
  );
}

export function useImageLayout(): ImageLayoutContextValue {
  return useContext(ImageLayoutContext) ?? DISABLED_IMAGE_LAYOUT;
}
