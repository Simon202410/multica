/**
 * Chat session-switch sheet — presented as a formSheet by the parent Stack.
 * Reads the session list from the chat cache and writes the user's pick
 * through a shared "active session" store so the chat tab picks it up on
 * dismiss.
 *
 * Why a tiny dedicated store: the chat tab's `activeSessionId` used to live
 * as a `useState` inside `chat.tsx`, but now that session picking happens
 * on a separate route screen, we need a cross-screen channel. Same minimum
 * pattern as `useNewIssueDraftStore` for the new-issue form.
 */
import { Alert, Pressable, ScrollView, View } from "react-native";
import { router } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { Ionicons } from "@expo/vector-icons";
import type { ChatSession } from "@multica/core/types";
import { Text } from "@/components/ui/text";
import { ActorAvatar } from "@/components/ui/actor-avatar";
import { EmptyState } from "@/components/ui/empty-state";
import { ListSkeleton } from "@/components/ui/state-view";
import { SheetHeader } from "@/components/ui/sheet-header";
import { HeaderIconButton } from "@/components/ui/header-icon-button";
import { SheetGroup } from "@/components/ui/sheet-list";
import { chatSessionsOptions } from "@/data/queries/chat";
import { useDeleteChatSession } from "@/data/mutations/chat";
import { useChatSessionPickerStore } from "@/data/stores/chat-session-picker-store";
import { useWorkspaceStore } from "@/data/workspace-store";
import { cn } from "@/lib/utils";
import { chatSessionDisplayTitle } from "@/lib/chat-session-title";
import { timeAgo } from "@/lib/time-ago";
import { useT } from "@/lib/i18n";
import { useColorScheme } from "@/lib/use-color-scheme";
import { THEME } from "@/lib/theme";

export default function ChatSessionsRoute() {
  const wsId = useWorkspaceStore((s) => s.currentWorkspaceId);
  const { t } = useT("chat");
  const { data: sessions = [], isLoading } = useQuery(chatSessionsOptions(wsId));
  const { colorScheme } = useColorScheme();
  const theme = THEME[colorScheme];
  const activeSessionId = useChatSessionPickerStore((s) => s.activeSessionId);
  const requestSelect = useChatSessionPickerStore((s) => s.requestSelect);
  const deleteSession = useDeleteChatSession();

  const confirmDelete = (session: ChatSession) => {
    Alert.alert(
      t("alerts.delete_title"),
      chatSessionDisplayTitle(session.title, t),
      [
        { text: t("common:actions.cancel"), style: "cancel" },
        {
          text: t("alerts.delete_confirm"),
          style: "destructive",
          onPress: () => {
            deleteSession.mutate(session.id);
            // If we just deleted the active one, the chat tab clears its
            // local activeSessionId via the picker-store request.
            if (session.id === activeSessionId) {
              requestSelect(null);
            }
          },
        },
      ],
      { cancelable: true },
    );
  };

  return (
    <>
      <SheetHeader title={t("sessions.title")} />
      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerClassName="pb-6"
      >
        {isLoading ? (
          <ListSkeleton rows={5} avatarSize={36} />
        ) : sessions.length === 0 ? (
          <EmptyState
            icon="chatbubbles-outline"
            title={t("sessions.empty")}
            compact
          />
        ) : (
          <SheetGroup className="mt-1">
            {sessions.map((session, index) => {
            const selected = session.id === activeSessionId;
            const archived = session.status === "archived";
            const unread = session.unread_count ?? (session.has_unread ? 1 : 0);
            const preview = session.last_message?.content;
            const timestamp = session.last_message?.created_at ?? session.updated_at;
            return (
              <View
                key={session.id}
                className={cn(
                  "min-h-[66px] flex-row items-center gap-2 px-3.5 py-2.5",
                  index > 0 && "border-t border-border/40",
                  selected && "bg-secondary/45",
                )}
              >
                <Pressable
                  onPress={() => {
                    requestSelect(session.id);
                    router.back();
                  }}
                  onLongPress={() => confirmDelete(session)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  className="min-w-0 flex-1 flex-row items-center gap-3 active:bg-secondary/60"
                >
                  <ActorAvatar
                    type="agent"
                    id={session.agent_id}
                    size={36}
                    showPresence
                  />
                  <View className="min-w-0 flex-1 gap-0.5">
                    <View className="flex-row items-center gap-1.5">
                      {session.pinned ? (
                        <Ionicons
                          name="pin"
                          size={11}
                          color={theme.textTertiary}
                        />
                      ) : null}
                      <Text
                        className={cn(
                          "flex-1 text-body-sm text-foreground",
                          session.has_unread ? "font-semibold" : "font-medium",
                        )}
                        numberOfLines={1}
                      >
                        {chatSessionDisplayTitle(session.title, t)}
                      </Text>
                    </View>
                    <Text className="text-footnote text-tertiary" numberOfLines={1}>
                      {archived
                        ? t("sessions.archived")
                        : (preview || t("sessions.empty"))}
                    </Text>
                  </View>
                  <View className="items-end gap-1.5">
                    <Text className="text-caption text-tertiary">
                      {timeAgo(timestamp)}
                    </Text>
                    {unread > 0 ? (
                      <View className="h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1.5">
                        <Text className="text-micro font-semibold tabular-nums text-brand-foreground">
                          {unread > 99 ? "99+" : unread}
                        </Text>
                      </View>
                    ) : selected ? (
                      <Ionicons
                        name="checkmark"
                        size={16}
                        color={theme.brand}
                      />
                    ) : null}
                  </View>
                </Pressable>
                <HeaderIconButton
                  name="ellipsis-horizontal"
                  iconSize={19}
                  onPress={() => confirmDelete(session)}
                  accessibilityLabel={t("a11y.session_actions")}
                />
              </View>
            );
            })}
          </SheetGroup>
        )}
      </ScrollView>
    </>
  );
}
