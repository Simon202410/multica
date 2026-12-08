/**
 * ↑ submit icon button rendered in the new-issue modal's Stack header
 * (headerRight slot). Reuses the app-wide translucent glass header
 * surface so it pairs with ModalCloseButton on the left instead of
 * introducing a second button style. The glyph carries the state: brand
 * when the draft can be submitted, muted while disabled. Shows a spinner
 * instead of the arrow while the mutation is in-flight, so the user
 * can't double-tap.
 */
import { ActivityIndicator, Pressable, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { useColorScheme } from "@/lib/use-color-scheme";
import { THEME } from "@/lib/theme";
import { HEADER_ICON_BUTTON_SURFACE } from "@/components/ui/header-icon-button";

interface Props {
  disabled: boolean;
  onPress: () => void;
  loading?: boolean;
}

export function SubmitIssueButton({ disabled, onPress, loading }: Props) {
  const { t } = useT("issues");
  const { colorScheme } = useColorScheme();
  const interactive = !disabled && !loading;
  return (
    <Pressable
      onPress={interactive ? onPress : undefined}
      hitSlop={8}
      accessibilityLabel={t("new.create")}
      accessibilityState={{ disabled: !interactive, busy: loading }}
      className={cn(interactive && "active:opacity-60")}
    >
      <View
        className={cn(
          HEADER_ICON_BUTTON_SURFACE,
          "items-center justify-center",
        )}
      >
        {loading ? (
          <ActivityIndicator
            size="small"
            color={THEME[colorScheme].brand}
          />
        ) : (
          <Ionicons
            name="arrow-up"
            size={18}
            color={
              interactive
                ? THEME[colorScheme].brand
                : THEME[colorScheme].textPlaceholder
            }
          />
        )}
      </View>
    </Pressable>
  );
}
