import type { ReactNode } from "react";
import { Platform, View } from "react-native";
import { router } from "expo-router";
import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { Text } from "@/components/ui/text";
import { IconButton } from "@/components/ui/icon-button";
import { useT } from "@/lib/i18n";
import { useColorScheme } from "@/lib/use-color-scheme";

interface Props {
  title: string;
  right?: ReactNode;
  onClose?: () => void;
}

const LIQUID_GLASS = Platform.OS === "ios" && isLiquidGlassAvailable();

/**
 * Sheet close affordance: a 36pt Liquid Glass lens on iOS 26+, the shared
 * translucent token surface elsewhere. The hairline rim is drawn on top of the
 * native material because a glass button sitting on a sheet's own glass reads
 * as a flat tint without an edge.
 *
 * The close stays explicit on both platforms: the grabber and swipe-down are
 * discoverable but not obvious, and a sheet opened above another sheet has no
 * back target otherwise.
 */
function SheetCloseButton({
  onPress,
  accessibilityLabel,
}: {
  onPress: () => void;
  accessibilityLabel: string;
}) {
  const { colorScheme } = useColorScheme();
  const rim = colorScheme === "dark" ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.7)";
  if (!LIQUID_GLASS) {
    return (
      <IconButton
        name="close"
        iconSize={16}
        hitSlop={8}
        onPress={onPress}
        accessibilityLabel={accessibilityLabel}
        className="size-9 rounded-full border border-border/60 bg-card/85 active:bg-secondary"
      />
    );
  }

  return (
    <View style={{ width: 36, height: 36 }}>
      <GlassView
        glassEffectStyle="regular"
        isInteractive
        style={{ width: 36, height: 36, borderRadius: 18, overflow: "hidden" }}
      >
        <IconButton
          name="close"
          iconSize={15}
          hitSlop={8}
          onPress={onPress}
          accessibilityLabel={accessibilityLabel}
          className="size-9 rounded-full bg-transparent active:bg-transparent"
        />
      </GlassView>
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          borderRadius: 18,
          borderWidth: 0.5,
          borderColor: rim,
        }}
      />
    </View>
  );
}

/**
 * Sheet heading: title left, optional inline action and the glass close button
 * right, on the sheet's own material — no fill and no divider band, so the
 * panel still reads as one native sheet instead of a page with a toolbar
 * bolted on top.
 */
export function SheetHeader({ title, right, onClose }: Props) {
  const { t } = useT();

  return (
    <View
      collapsable={false}
      className="shrink-0 flex-row items-center gap-2 px-4"
      style={{ height: 56 }}
    >
      <Text
        className="min-w-0 flex-1 text-body-lg font-semibold text-foreground"
        numberOfLines={1}
      >
        {title}
      </Text>
      {right}
      <SheetCloseButton
        onPress={onClose ?? (() => router.back())}
        accessibilityLabel={t("common:actions.close")}
      />
    </View>
  );
}
