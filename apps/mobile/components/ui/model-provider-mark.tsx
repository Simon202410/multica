import { Ionicons } from "@expo/vector-icons";
import { useColorScheme } from "nativewind";
import Svg, { Path } from "react-native-svg";
import {
  MODEL_MARK_DATA,
} from "@multica/core/agents/model-mark-data";
import { THEME } from "@/lib/theme";

function isModelMarkKey(provider: string): provider is keyof typeof MODEL_MARK_DATA {
  return Object.prototype.hasOwnProperty.call(MODEL_MARK_DATA, provider);
}

/**
 * Model-provider mark shared with web's ProviderLogo (same path data), sized
 * for the circular model badge on agent avatars. Providers without a shared
 * mark fall back to a neutral chip glyph so every agent still reads as having
 * a model badge.
 */
export function ModelProviderMark({
  provider,
  size,
}: {
  provider: string;
  size: number;
}) {
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === "dark";
  const foreground = dark ? THEME.dark.foreground : THEME.light.foreground;
  const muted = dark ? THEME.dark.mutedForeground : THEME.light.mutedForeground;

  if (!isModelMarkKey(provider)) {
    return <Ionicons name="hardware-chip-outline" size={size} color={muted} />;
  }

  const mark = MODEL_MARK_DATA[provider];
  const fill = mark.fill === "currentColor" ? foreground : mark.fill;
  return (
    <Svg width={size} height={size} viewBox={mark.viewBox}>
      <Path d={mark.path} fill={fill} />
    </Svg>
  );
}
