import { cn } from "@/lib/utils";
import { IconButton, type IconButtonProps } from "@/components/ui/icon-button";

/**
 * Circular header action used on tab roots and the chat title bar.
 * Keeps the 44pt iOS target while the visible surface stays at 40pt.
 */
export function HeaderIconButton({
  className,
  hitSlop = 4,
  ...props
}: Omit<IconButtonProps, "hitSlop"> & { hitSlop?: number }) {
  return (
    <IconButton
      hitSlop={hitSlop}
      className={cn(
        "size-10 rounded-full border border-border/60 bg-card/95 shadow-sm shadow-black/5 active:bg-secondary",
        className,
      )}
      {...props}
    />
  );
}
