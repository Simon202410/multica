import { Platform } from "react-native";
import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { cn } from "@/lib/utils";
import { IconButton, type IconButtonProps } from "@/components/ui/icon-button";

/**
 * Fallback surface for platforms without the native Liquid Glass API
 * (Android, web, iOS < 26, or iOS with the effect unavailable).
 */
const FALLBACK_SURFACE =
  "size-10 rounded-full border border-border/60 bg-card/95 shadow-sm shadow-black/5";

/**
 * Circular header action used on tab roots, the chat title bar and modal
 * headers. On iOS 26+ it renders the native Liquid Glass material through
 * `expo-glass-effect`; elsewhere it falls back to the translucent token
 * surface. Keeps the 44pt iOS target while the visible surface stays at
 * 40pt.
 */
export function HeaderIconButton({
  className,
  hitSlop = 4,
  ...props
}: Omit<IconButtonProps, "hitSlop"> & { hitSlop?: number }) {
  const liquidGlass = Platform.OS === "ios" && isLiquidGlassAvailable();
  const button = (
    <IconButton
      hitSlop={hitSlop}
      className={cn(
        "size-10 rounded-full",
        liquidGlass
          ? "bg-transparent active:bg-transparent"
          : cn(FALLBACK_SURFACE, "active:bg-secondary"),
        className,
      )}
      {...props}
    />
  );
  if (!liquidGlass) return button;
  return (
    <GlassView
      glassEffectStyle="regular"
      isInteractive
      style={{ width: 40, height: 40, borderRadius: 20, overflow: "hidden" }}
    >
      {button}
    </GlassView>
  );
}
