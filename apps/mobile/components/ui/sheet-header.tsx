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
 * Sheet heading: title left, optional inline action and the close button right,
 * on the sheet's own material — no fill and no divider band.
 *
 * The close is `HeaderIconButton`, the exact component behind the Inbox tab's
 * overflow / search / create buttons: the same 40pt Liquid Glass lens on
 * iOS 26+, the same translucent token surface elsewhere. Do not hand-roll a
 * ring, tint, or clear-style wrapper on top of it — that is what made the
 * button read as a flat bordered circle instead of the tab-root glass.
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
        iconSize={18}
        onPress={onClose ?? (() => router.back())}
        accessibilityLabel={t("common:actions.close")}
      />
    </View>
  );
}
