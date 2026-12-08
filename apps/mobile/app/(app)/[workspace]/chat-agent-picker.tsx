/**
 * Agent picker — native formSheet route opened from the chat tab's "new
 * chat" action when the workspace has more than one usable agent. The sheet
 * container, grabber, detents and the translucent material all come from
 * iOS; the body renders a quiet centred title and the agent list as an inset
 * grouped card so the sheet reads as one native panel.
 *
 * The pick travels back through `chat-agent-picker-store` so the chat tab
 * can switch agent on dismiss, the same way `chat-sessions` hands back a
 * session.
 */
import { ScrollView } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { ActorAvatar } from "@/components/ui/actor-avatar";
import { EmptyState } from "@/components/ui/empty-state";
import { SheetHeader } from "@/components/ui/sheet-header";
import { SheetGroup, SheetRow } from "@/components/ui/sheet-list";
import { ListSkeleton } from "@/components/ui/state-view";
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
    <>
      <SheetHeader title={t("picker.title")} />
      <ScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerClassName="pb-8"
      >
        {isPending ? (
          <ListSkeleton rows={4} avatarSize={38} />
        ) : agents.length === 0 ? (
          <EmptyState icon="sparkles-outline" title={t("picker.empty")} compact />
        ) : (
          <SheetGroup className="mt-1">
            {agents.map((agent, index) => {
              const selected = agent.id === activeAgentId;
              const runtimeBound = isAgentRuntimeBound(agent);
              return (
                <SheetRow
                  key={agent.id}
                  title={agent.name}
                  subtitle={
                    runtimeBound ? agent.description : t("picker.needs_runtime")
                  }
                  separator={index > 0}
                  selected={selected}
                  disabled={!runtimeBound}
                  leading={
                    <ActorAvatar
                      type="agent"
                      id={agent.id}
                      size={38}
                      showPresence
                    />
                  }
                  trailing={
                    selected ? (
                      <Ionicons name="checkmark" size={18} color={theme.brand} />
                    ) : null
                  }
                  onPress={() => {
                    requestSelect(agent.id);
                    router.back();
                  }}
                />
              );
            })}
          </SheetGroup>
        )}
      </ScrollView>
    </>
  );
}
