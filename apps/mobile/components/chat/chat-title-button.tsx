/**
 * Tappable title control for the Chat tab header: the agent's avatar, its name,
 * the open conversation's title as a quiet secondary label, then the chevron
 * that marks the row as the entry to the sessions + agent picker sheet.
 *
 * Reads left to right on one line — avatar → name → conversation → chevron —
 * inside the header's left-aligned title slot, truncating before it can reach
 * the trailing actions.
 */
import { Pressable, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { Agent, ChatSession } from "@multica/core/types";
import { Text } from "@/components/ui/text";
import { ActorAvatar } from "@/components/ui/actor-avatar";
import { chatSessionDisplayTitle } from "@/lib/chat-session-title";
import { useT } from "@/lib/i18n";
import { useColorScheme } from "@/lib/use-color-scheme";
import { THEME } from "@/lib/theme";

interface Props {
  currentSession: ChatSession | null;
  currentAgent: Agent | null;
  onPress: () => void;
}

export function ChatTitleButton({
  currentSession,
  currentAgent,
  onPress,
}: Props) {
  const { t } = useT("chat");
  const { colorScheme } = useColorScheme();
  const agentName = currentAgent?.name ?? t("title.fallback");
  const subtitle = chatSessionDisplayTitle(currentSession?.title, t);

  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      // `-ml-2`/`pl-2`: keep the pill's press feedback while the avatar still
      // sits on the header's 16pt gutter.
      className="-ml-2 max-w-full shrink flex-row items-center gap-2 rounded-full py-1 pl-2 pr-2 active:bg-secondary/60"
      accessibilityRole="button"
      accessibilityLabel={t("a11y.sessions_agent_picker")}
    >
      <ActorAvatar
        type={currentAgent ? "agent" : null}
        id={currentAgent?.id ?? null}
        size={32}
        showPresence
      />
      <View className="min-w-0 shrink flex-row items-center gap-1.5">
        <Text
          className="shrink text-body font-semibold text-foreground"
          numberOfLines={1}
        >
          {agentName}
        </Text>
        <Text
          className="shrink text-caption text-tertiary"
          numberOfLines={1}
        >
          {subtitle}
        </Text>
        <Ionicons
          name="chevron-down"
          size={12}
          color={THEME[colorScheme].textTertiary}
        />
      </View>
    </Pressable>
  );
}
