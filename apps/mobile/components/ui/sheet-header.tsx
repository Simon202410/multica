import type { ReactNode } from "react";
import { View } from "react-native";
import { router } from "expo-router";
import { Text } from "@/components/ui/text";
import { HeaderIconButton } from "@/components/ui/header-icon-button";
import { useT } from "@/lib/i18n";

interface Props {
  title: string;
  right?: ReactNode;
  onClose?: () => void;
}

/**
 * Sheet heading: title left, optional inline action and the glass close button
 * right, on the sheet's own material — no fill and no divider band, so the
 * panel still reads as one native sheet instead of a page with a toolbar
 * bolted on top.
 *
 * The close affordance stays explicit on both platforms: the grabber and
 * swipe-down are discoverable but not obvious, and a sheet opened from a
 * sheet gives no back target otherwise.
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
      <HeaderIconButton
        name="close"
        iconSize={16}
        onPress={onClose ?? (() => router.back())}
        accessibilityLabel={t("common:actions.close")}
      />
    </View>
  );
}
