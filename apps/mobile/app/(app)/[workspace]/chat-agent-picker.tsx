/**
 * Agent picker — native formSheet route opened from the chat tab's "new
 * chat" action when the workspace has more than one usable agent. The sheet
 * container, grabber, detents and header all come from iOS; the body only
 * renders the agent list.
 *
 * The pick travels back through `chat-agent-picker-store` so the chat tab
 * can switch agent on dismiss, the same way `chat-sessions` hands back a
 * session.
 */
import { Pressable, ScrollView, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Text } from "@/components/ui/text";
import { ActorAvatar } from "@/components/ui/actor-avatar";
import { EmptyState } from "@/components/ui/empty-state";
import { ListSkeleton } from "@/components/ui/state-view";
import { cn } from "@/lib/utils";
import { isAgentRuntimeBound } from "@/lib/is-agent-runtime-bound";
import { useAssignableAgents } from "@/lib/assignable-agents";
import { useChatAgentPickerStore } from "@/data/stores/chat-agent-picker-store";
import { useColorScheme } from "@/lib/use-color-scheme";
import { THEME } from "@/lib/theme";
import { useT } from "@/lib/i18n";

export default function ChatAgentPickerRoute() {
  const { t } = useT("chat");
  const { colorScheme } = useColorScheme();
  const theme = THEME[colorScheme];
  const { agents, isPending } = useAssignableAgents();
  const activeAgentId = useChatAgentPickerStore((s) => s.activeAgentId);
  const requestSelect = useChatAgentPickerStore((s) => s.requestSelect);

  return (
    <ScrollView
      className="flex-1"
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
    >
      {isPending ? (
        <ListSkeleton rows={4} avatarSize={38} />
      ) : agents.length === 0 ? (
        <EmptyState icon="sparkles-outline" title={t("picker.empty")} compact />
      ) : (
        agents.map((agent) => {
          const selected = agent.id === activeAgentId;
          const runtimeBound = isAgentRuntimeBound(agent);
          return (
            <Pressable
              key={agent.id}
              disabled={!runtimeBound}
              accessibilityRole="button"
              accessibilityLabel={agent.name}
              accessibilityState={{ selected, disabled: !runtimeBound }}
              onPress={() => {
                requestSelect(agent.id);
                router.back();
              }}
              className={cn(
                "min-h-[64px] flex-row items-center gap-3 border-b border-border/50 px-4 py-2.5 active:bg-secondary/60",
                selected && "bg-secondary/45",
                !runtimeBound && "opacity-50",
              )}
            >
              <ActorAvatar type="agent" id={agent.id} size={38} showPresence />
              <View className="min-w-0 flex-1">
                <Text
                  className="text-body-sm font-medium text-foreground"
                  numberOfLines={1}
                >
                  {agent.name}
                </Text>
                {agent.description ? (
                  <Text
                    className="mt-0.5 text-footnote text-tertiary"
                    numberOfLines={1}
                  >
                    {agent.description}
                  </Text>
                ) : null}
              </View>
              {!runtimeBound ? (
                <Text className="text-caption font-medium text-warning">
                  {t("picker.needs_runtime")}
                </Text>
              ) : null}
              {selected ? (
                <Ionicons name="checkmark" size={18} color={theme.brand} />
              ) : null}
            </Pressable>
          );
        })
      )}
    </ScrollView>
  );
}
