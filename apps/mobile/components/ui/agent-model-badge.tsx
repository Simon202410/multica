import { View } from "react-native";
import { useColorScheme } from "nativewind";
import { THEME } from "@/lib/theme";
import { ModelProviderMark } from "./model-provider-mark";

/**
 * Circular model badge at the avatar's bottom-left. Mirrors the web avatar
 * badge chrome: background-coloured circle with a border, holding the
 * provider mark; overlaps the avatar slightly so it reads as a corner tag.
 */
export function AgentModelBadge({
  provider,
  size,
}: {
  provider: string;
  size: number;
}) {
  const { colorScheme } = useColorScheme();
  const theme = colorScheme === "dark" ? THEME.dark : THEME.light;
  const diameter = Math.max(8, Math.round(size * 0.48));
  const offsetX = Math.round(size * 0.02);
  const offsetY = Math.round(size * 0.08);

  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: -offsetX,
        bottom: -offsetY,
        width: diameter,
        height: diameter,
        borderRadius: diameter / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: theme.background,
        borderWidth: 1,
        borderColor: theme.border,
      }}
    >
      <ModelProviderMark provider={provider} size={Math.round(diameter * 0.62)} />
    </View>
  );
}
