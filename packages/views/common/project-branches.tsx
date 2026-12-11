"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { chatSessionsOptions } from "@multica/core/chat/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { AppLink } from "../navigation";
import { issueListOptions } from "@multica/core/issues/queries";
import { projectResourcesOptions } from "@multica/core/projects";
import { useWorkspaceId } from "@multica/core/hooks";
import type { LocalDirectoryResourceRef, ProjectResource } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { useT } from "../i18n";
import { useLocalDaemonStatus } from "../platform";
import { canInspectLocalBranches, listLocalBranches } from "../platform/local-branches";
import { LocalBranchRow } from "./local-branch-row";

interface BranchViewProps {
  projectId: string;
  conversationId?: string;
  taskId?: string;
  onAskAgent?: (prompt: string) => void | Promise<unknown>;
}

type Folder = ProjectResource & { resource_ref: LocalDirectoryResourceRef };

export function ProjectBranches(props: BranchViewProps) {
  const wsId = useWorkspaceId();
  const { t } = useT("projects");
  const { daemonId } = useLocalDaemonStatus();
  const resources = useQuery(projectResourcesOptions(wsId, props.projectId));
  const folders = resources.data?.filter((resource): resource is Folder => resource.resource_type === "local_directory");
  const inline = !!props.conversationId;
  if (resources.isPending) return inline ? null : <Spinner />;
  if (resources.isError) return inline ? null : <Button onClick={() => void resources.refetch()}>{t(($) => $.access.retry)}</Button>;
  return (
    <div className={inline ? undefined : "min-h-0 space-y-4 overflow-y-auto p-4"}>
      {!inline && !folders?.length && <p className="text-caption text-muted-foreground">{t(($) => $.resources.branches_no_folder)}</p>}
      {folders?.map((folder) => {
        const local = canInspectLocalBranches() && !!daemonId && daemonId === folder.resource_ref.daemon_id;
        if (inline && !local) return null;
        return <section key={folder.id} className="space-y-1">
          {!inline && <h3 className="text-body font-medium">{folder.label || folder.resource_ref.local_path.split(/[/\\]/).filter(Boolean).at(-1)}</h3>}
          {local ? <FolderBranches {...props} path={folder.resource_ref.local_path} /> : <p className="text-caption text-muted-foreground">{t(($) => $.resources.branches_state_elsewhere)}</p>}
        </section>;
      })}
    </div>
  );
}

function FolderBranches({ path, conversationId, taskId, onAskAgent }: BranchViewProps & { path: string }) {
  const wsId = useWorkspaceId();
  const { t } = useT("projects");
  const qc = useQueryClient();
  const paths = useWorkspacePaths();
  const [asking, setAsking] = useState(false);
  const branches = useQuery({ queryKey: ["local-branches", path], queryFn: () => listLocalBranches(path), refetchOnMount: "always" });
  const issues = useQuery({ ...issueListOptions(wsId), enabled: !conversationId });
  const chats = useQuery({ ...chatSessionsOptions(wsId), enabled: !conversationId });
  const refresh = () => qc.invalidateQueries({ queryKey: ["local-branches", path] });
  if (branches.isPending) return conversationId ? null : <Spinner />;
  if (!branches.data?.ok) return conversationId ? null : <Button onClick={() => void refresh()}>{t(($) => $.access.retry)}</Button>;
  const rows = branches.data.branches.filter((row) => row.workspace_id === wsId && (!conversationId || (row.conversation_id === conversationId && (!row.task_id || row.task_id === taskId))));
  if (rows.length === 0) return conversationId ? null : <p className="text-caption text-muted-foreground">{t(($) => $.resources.branches_empty)}</p>;
  return <ul className="space-y-2">{rows.map((row) => {
    const issue = !conversationId && issues.data?.find((item) => item.id === row.conversation_id);
    const chat = !conversationId && chats.data?.find((item) => item.id === row.conversation_id);
    const source = issue ? { title: issue.title, href: paths.issueDetail(issueRouteRef(issue)) }
      : chat ? { title: chat.title || row.branch, href: paths.chat() + "?session=" + encodeURIComponent(chat.id) } : null;
    return <li key={row.branch}>
      {source && <AppLink href={source.href} className="px-2 text-caption font-medium hover:underline">{source.title}</AppLink>}
      <LocalBranchRow path={path} branch={row} onMerged={refresh} askingAgent={asking}
        agentName={onAskAgent ? t(($) => $.resources.branch_agent) : undefined}
        onAskAgent={onAskAgent && row.target ? async () => {
          if (asking) return;
          setAsking(true);
          try { await onAskAgent(t(($) => $.resources.branch_resolve_prompt, { branch: row.branch, target: row.target! })); }
          finally { setAsking(false); }
        } : undefined} />
    </li>;
  })}</ul>;
}
