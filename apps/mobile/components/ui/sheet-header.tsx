import type { ReactNode } from "react";
import { Platform, View } from "react-native";
import { router } from "expo-router";
import { Text } from "@/components/ui/text";
import { IconButton } from "@/components/ui/icon-button";
import { useT } from "@/lib/i18n";

interface Props {
  title: string;
  right?: ReactNode;
  onClose?: () => void;
}

/**
 * Sheet heading.
 *
 * A form sheet's own material is the panel, so the heading is a quiet centred
 * label with no fill and no divider — the title sits on the sheet the way it
 * does in a native iOS sheet. `right` is an inline action that floats over the
 * trailing edge so the title keeps its optical centre.
 *
 * iOS dismisses by grabber or swipe, so it gets no close button; Android has
 * neither the material nor the grabber, so it keeps the explicit close.
 */
export function SheetHeader({ title, right, onClose }: Props) {
  const { t } = useT();

  return (
    <View
      collapsable={false}
      className="shrink-0 flex-row items-center justify-center px-4"
      style={{ height: 44 }}
    >
      <Text
        className="text-footnote font-semibold text-muted-foreground"
        numberOfLines={1}
      >
        {title}
      </Text>
      <View className="absolute right-3 flex-row items-center gap-1">
        {right}
        {Platform.OS === "ios" ? null : (
          <IconButton
            name="close"
            iconSize={16}
            variant="ghost"
            className="size-8 rounded-full"
            hitSlop={8}
            onPress={onClose ?? (() => router.back())}
            accessibilityLabel={t("common:actions.close")}
          />
        )}
      </View>
    </View>
  );
}
