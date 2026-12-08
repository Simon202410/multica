import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/**
 * Inset grouped list for formSheet content.
 *
 * iOS sheets draw a translucent material behind their content, so a sheet list
 * is an inset card of translucent rows with hairlines between them, not a
 * full-bleed surface with a background of its own. Keeping the card and the
 * separators in one place is what makes every picker read as the same native
 * sheet instead of a page that happens to be presented modally.
 */
export function SheetGroup({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <View
      className={cn(
        "mx-3 overflow-hidden rounded-2xl border border-border/40 bg-card/70",
        className,
      )}
    >
      {children}
    </View>
  );
}

interface SheetRowProps {
  title: string;
  subtitle?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  selected?: boolean;
  disabled?: boolean;
  /** Hairline above the row. Omit on the first row of a group. */
  separator?: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
}

export function SheetRow({
  title,
  subtitle,
  leading,
  trailing,
  selected = false,
  disabled = false,
  separator = false,
  onPress,
  accessibilityLabel,
}: SheetRowProps) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ selected, disabled }}
      className={cn(
        "min-h-[60px] flex-row items-center gap-3 px-3.5 py-2.5 active:bg-secondary/60",
        separator && "border-t border-border/40",
        selected && "bg-secondary/45",
        disabled && "opacity-50",
      )}
    >
      {leading}
      <View className="min-w-0 flex-1">
        <Text
          className="text-body-sm font-medium text-foreground"
          numberOfLines={1}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text className="mt-0.5 text-footnote text-tertiary" numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {trailing}
    </Pressable>
  );
}
