/**
 * More tab root — account, workspace and workspace-wide browse entries,
 * drawn as a full page under the tab-root <Header> like Inbox / My Issues /
 * Chat instead of the popover that used to open above the tab.
 *
 * Rows keep the order and destinations the popover had:
 *   - Account row → /more/settings (profile, notifications, appearance,
 *     language, workspaces, sign out)
 *   - Workspace row → /switch-workspace formSheet. Disabled when the user
 *     belongs to a single workspace so it can't open a sheet with nothing to
 *     switch between.
 *   - Pinned / Issues / Projects → the workspace-wide browse screens web keeps
 *     in its sidebar.
 *
 * Every destination is a pushed route registered in
 * `(app)/[workspace]/_layout.tsx`, so it keeps the native iOS back button and
 * swipe-to-dismiss. Glyphs are SF Symbols via expo-image, the same source the
 * tab bar icons use.
 */
import { Image as ExpoImage } from "expo-image";
import { Pressable, ScrollView, View } from "react-native";
import { router } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { Text } from "@/components/ui/text";
import { Header } from "@/components/ui/header";
import { Separator } from "@/components/ui/separator";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { WorkspaceAvatar } from "@/components/workspace/workspace-avatar";
import { workspaceListOptions } from "@/data/queries/workspaces";
import { useAuthStore } from "@/data/auth-store";
import { useWorkspaceStore } from "@/data/workspace-store";
import { resolveAttachmentUrl } from "@/lib/attachment-url";
import { useT } from "@/lib/i18n";
import { useColorScheme } from "@/lib/use-color-scheme";
import { THEME } from "@/lib/theme";

interface NavItem {
  labelKey: "more_menu.pinned" | "more_menu.issues" | "more_menu.projects";
  /** SF Symbol name, rendered via expo-image `source: "sf:<name>"`. */
  icon: string;
  /** Path under /:slug/ — final href is `/${slug}${path}`. */
  path: string;
}

const NAV_ITEMS: NavItem[] = [
  { labelKey: "more_menu.pinned", icon: "pin", path: "/more/pins" },
  { labelKey: "more_menu.issues", icon: "list.bullet", path: "/more/issues" },
  { labelKey: "more_menu.projects", icon: "square.stack", path: "/more/projects" },
];

export default function MorePage() {
  const wsSlug = useWorkspaceStore((s) => s.currentWorkspaceSlug);
  const user = useAuthStore((s) => s.user);
  const { data: workspaces } = useQuery(workspaceListOptions());
  const { t } = useT("navigation");
  const { t: tSettings } = useT("settings");
  const { colorScheme } = useColorScheme();
  const theme = THEME[colorScheme];

  const currentWorkspace = workspaces?.find((w) => w.slug === wsSlug);
  // Single-workspace users can't switch anywhere; the row stays visible but
  // inert, matching the popover's disabled WorkspaceCard.
  const canSwitchWorkspace = (workspaces?.length ?? 0) > 1;
  const workspaceName =
    currentWorkspace?.name ?? tSettings("account.workspace");
  const initial = (user?.name ?? user?.email ?? "U").charAt(0).toUpperCase();
  const avatarUrl = resolveAttachmentUrl(user?.avatar_url);

  const push = (path: string) => {
    if (wsSlug) router.push(`/${wsSlug}${path}`);
  };

  return (
    <View className="flex-1 bg-background">
      <Header title={t("tabs.more")} />

      <ScrollView contentContainerClassName="px-4 pt-2 pb-8 gap-4">
        <View className="overflow-hidden rounded-xl border border-border bg-card">
          <MoreRow
            onPress={() => push("/more/settings")}
            accessibilityLabel={t("more_menu.account_settings")}
            chevronTint={theme.mutedForeground}
            leading={
              <Avatar alt={user?.name ?? ""} className="size-9">
                {avatarUrl ? (
                  <AvatarImage source={{ uri: avatarUrl }} />
                ) : null}
                <AvatarFallback>
                  <Text className="text-xs font-semibold text-muted-foreground">
                    {initial}
                  </Text>
                </AvatarFallback>
              </Avatar>
            }
            title={user?.name ?? "—"}
            subtitle={user?.email}
          />

          <Separator />

          <MoreRow
            onPress={() => push("/switch-workspace")}
            disabled={!canSwitchWorkspace}
            accessibilityLabel={
              canSwitchWorkspace
                ? tSettings("workspace.switch")
                : workspaceName
            }
            chevronTint={theme.mutedForeground}
            leading={
              <WorkspaceAvatar
                name={workspaceName}
                avatarUrl={currentWorkspace?.avatar_url}
                size={32}
              />
            }
            title={workspaceName}
          />
        </View>

        <View className="overflow-hidden rounded-xl border border-border bg-card">
          {NAV_ITEMS.map((item, idx) => (
            <View key={item.path}>
              {idx > 0 ? <Separator /> : null}
              <MoreRow
                onPress={() => push(item.path)}
                accessibilityLabel={t(item.labelKey)}
                chevronTint={theme.mutedForeground}
                leading={
                  <ExpoImage
                    source={`sf:${item.icon}`}
                    tintColor={theme.foreground}
                    style={{ width: 18, height: 18 }}
                  />
                }
                title={t(item.labelKey)}
              />
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

function MoreRow({
  onPress,
  leading,
  title,
  subtitle,
  chevronTint,
  accessibilityLabel,
  disabled = false,
}: {
  onPress: () => void;
  leading: React.ReactNode;
  title: string;
  subtitle?: string | null;
  chevronTint: string;
  accessibilityLabel: string;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      className="min-h-[56px] flex-row items-center gap-3 px-4 py-2.5 active:bg-secondary"
    >
      {leading}
      <View className="min-w-0 flex-1">
        <Text
          className="text-body-sm font-medium text-foreground"
          numberOfLines={1}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text
            className="mt-0.5 text-caption text-tertiary"
            numberOfLines={1}
          >
            {subtitle}
          </Text>
        ) : null}
      </View>
      {disabled ? null : (
        <ExpoImage
          source="sf:chevron.right"
          tintColor={chevronTint}
          style={{ width: 12, height: 12 }}
        />
      )}
    </Pressable>
  );
}
