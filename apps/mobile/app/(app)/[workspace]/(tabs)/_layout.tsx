/**
 * Bottom tab bar — JS `<Tabs>` from expo-router (react-navigation under the
 * hood). Every tab, More included, is a normal navigation target with its own
 * route under (tabs)/; Inbox, My Issues, Chat and More each render a tab-root
 * <Header> above their content.
 *
 * Active / inactive tint colors are derived from the current colour
 * scheme via THEME so dark mode picks contrasting values automatically.
 */
import { Tabs } from "expo-router";
import { Image } from "expo-image";
import { StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useWorkspaceStore } from "@/data/workspace-store";
import { useColorScheme } from "@/lib/use-color-scheme";
import { THEME } from "@/lib/theme";
import {
  useInboxUnreadCount,
  useChatUnreadMessageCount,
} from "@/lib/unread-counts";
import { useT } from "@/lib/i18n";

// Only override backgroundColor — @react-navigation/elements Badge internally
// sets borderRadius = size/2, height = size, minWidth = size, so a single
// character renders as a perfect circle. Overriding minWidth/fontSize here
// breaks that geometry. Text color is auto-derived from backgroundColor
// luminance by Badge itself (white on brand blue).
const BADGE_STYLE = {
  backgroundColor: THEME.light.brand,
};

export default function TabsLayout() {
  const { colorScheme } = useColorScheme();
  const theme = THEME[colorScheme];
  const insets = useSafeAreaInsets();
  const { t } = useT("navigation");

  const wsId = useWorkspaceStore((s) => s.currentWorkspaceId);
  const inboxUnread = useInboxUnreadCount(wsId);
  const chatUnread = useChatUnreadMessageCount(wsId);

  // Truncation aligned with web's sidebar badges: 99+ for both. `undefined`
  // makes React Navigation hide the badge, so zero-count is a free no-op.
  const inboxBadge =
    inboxUnread > 0 ? (inboxUnread > 99 ? "99+" : String(inboxUnread)) : undefined;
  const chatBadge =
    chatUnread > 0 ? (chatUnread > 99 ? "99+" : String(chatUnread)) : undefined;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.foreground,
        tabBarInactiveTintColor: theme.textTertiary,
        tabBarStyle: {
          backgroundColor: theme.background,
          borderTopColor: theme.border,
          borderTopWidth: StyleSheet.hairlineWidth,
          height: 52 + insets.bottom,
          paddingTop: 6,
          paddingBottom: insets.bottom + 4,
        },
        tabBarLabelStyle: {
          fontSize: 10,
          fontWeight: "600",
          letterSpacing: 0.1,
        },
        tabBarItemStyle: { paddingVertical: 0 },
      }}
    >
      <Tabs.Screen
        name="inbox"
        options={{
          title: t("tabs.inbox"),
          tabBarBadge: inboxBadge,
          tabBarBadgeStyle: BADGE_STYLE,
          tabBarIcon: ({ color, size, focused }) => (
            <Image
              source={focused ? "sf:tray.fill" : "sf:tray"}
              style={{ width: size, height: size, color }}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="my-issues"
        options={{
          title: t("tabs.my_issues"),
          tabBarIcon: ({ color, size, focused }) => (
            <Image
              source={focused ? "sf:checklist" : "sf:checklist.unchecked"}
              style={{ width: size, height: size, color }}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="chat"
        options={{
          title: t("tabs.chat"),
          tabBarBadge: chatBadge,
          tabBarBadgeStyle: BADGE_STYLE,
          tabBarIcon: ({ color, size, focused }) => (
            <Image
              source={focused ? "sf:bubble.left.fill" : "sf:bubble.left"}
              style={{ width: size, height: size, color }}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="more"
        options={{
          title: t("tabs.more"),
          tabBarIcon: ({ color, size }) => (
            <Image
              source="sf:ellipsis"
              style={{ width: size, height: size, color }}
            />
          ),
        }}
      />
    </Tabs>
  );
}
