/**
 * Mobile screen header — single row, slot-based. Rendered in the screen's
 * JSX (NOT a react-navigation header), so dynamic content reaches it as
 * plain props instead of `navigation.setOptions` closures.
 *
 *   <Header title="Inbox" right={<HeaderActions />} />
 *   <Header leading={<ChatTitleButton ... />} right={<ChatSessionActions ... />} />
 *
 * Self-handles the top safe area. Colors live on RNR tokens
 * (`bg-background`, `text-foreground`, `border-border`) so dark mode flips
 * via NativeWind without any logic here.
 *
 * Tab roots use a single 56pt control row: the title block takes the space
 * between the slots, left-aligned, actions at the trailing edge. A screen
 * whose title is itself a control (chat's session picker) passes it as
 * `leading`, which replaces the `title`/`subtitle` pair in that slot and
 * truncates instead of crowding the actions.
 *
 * For push screens (issue/[id], more/issues, etc.) keep using the native
 * Stack header — that's where the iOS back button + swipe-to-dismiss come
 * from. This component is for tab roots only.
 */
import type { ReactNode } from "react";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Text } from "@/components/ui/text";

interface Props {
  /** Title text (fallback when `leading` is not provided). */
  title?: string;
  /** Optional subtitle below the title. Ignored when `leading` is provided. */
  subtitle?: string;
  /**
   * Custom title control filling the title slot — wins over `title`. Use for
   * tappable titles, agent pickers, etc.
   */
  leading?: ReactNode;
  /** Fixed-width slot left of the title. Use sparingly — most screens just leave it null. */
  left?: ReactNode;
  /** Trailing slot — action buttons, menus, search/add toolbar. */
  right?: ReactNode;
}

export function Header({ title, subtitle, leading, left, right }: Props) {
  return (
    <SafeAreaView edges={["top"]} className="bg-background">
      <View className="h-14 flex-row items-center gap-2 px-4">
        {left ? (
          <View className="flex-row items-center gap-1">{left}</View>
        ) : null}
        {leading ? (
          <View className="min-w-0 flex-1 flex-row items-center">
            {leading}
          </View>
        ) : title ? (
          <View className="min-w-0 flex-1 gap-0.5">
            <Text
              className="text-title font-semibold tracking-[-0.02em] text-foreground"
              numberOfLines={1}
            >
              {title}
            </Text>
            {subtitle ? (
              <Text
                className="text-footnote text-muted-foreground"
                numberOfLines={1}
              >
                {subtitle}
              </Text>
            ) : null}
          </View>
        ) : (
          <View className="flex-1" />
        )}
        <View className="flex-row items-center gap-1">{right}</View>
      </View>
    </SafeAreaView>
  );
}
