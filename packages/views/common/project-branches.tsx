"use client";

import { toast } from "sonner";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { chatSessionsOptions } from "@multica/core/chat/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { AppLink } from "../navigation";
import { issueListOptions } from "@multica/core/issues/queries";
import { projectResourceBranchIssuesOptions, projectResourcesOptions } from "@multica/core/projects";
import { useActorName } from "@multica/core/workspace/hooks";
import { useWorkspaceId } from "@multica/core/hooks";
import type { LocalDirectoryResourceRef, ProjectResource } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { ChevronRight, FolderGit, Milestone } from "@multica/ui/icons";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@multica/ui/components/ui/collapsible";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { ActorAvatar } from "./actor-avatar";
import { StatusIcon } from "../issues/components/status-icon";
import { useStatusLabel } from "../issues/utils/status-label";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { useT } from "../i18n";
import { useLocalDaemonStatus } from "../platform";
import { canInspectLocalBranches, listLocalBranches, pushLocalBranch, type LocalBranch, type LocalPushTarget } from "../platform/local-branches";
import { OBJECT_PAGE_BODY, ObjectSection } from "../layout/object-page";
import { cn } from "@multica/ui/lib/utils";
import { BranchPushControl } from "./branch-push-control";
import { UpstreamCard } from "./upstream-card";
import { cardPushTarget, ProjectBranchCard } from "./project-branch-card";
import { formatHygienePaths, LocalBranchRow } from "./local-branch-row";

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
    <div className={inline ? undefined : "min-h-0 flex-1 overflow-y-auto"}>
      <div className={inline ? undefined : cn(OBJECT_PAGE_BODY, "space-y-8")}>
      {!inline && !folders?.length && <p className="text-caption text-muted-foreground">{t(($) => $.resources.branches_no_folder)}</p>}
      {folders?.map((folder) => {
        const local = canInspectLocalBranches() && !!daemonId && daemonId === folder.resource_ref.daemon_id;
        if (inline && !local) return null;
        return <section key={folder.id} className={inline ? undefined : "space-y-4"}>
          {!inline && <h3 className="flex items-center gap-2 text-title font-semibold"><FolderGit className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />{folder.label || folder.resource_ref.local_path.split(/[/\\]/).filter(Boolean).at(-1)}</h3>}
          {local && !inline && <UpstreamCard projectId={props.projectId} path={folder.resource_ref.local_path} />}
          {local ? <FolderBranches {...props} resourceId={folder.id} path={folder.resource_ref.local_path} /> : <p className="text-caption text-muted-foreground">{t(($) => $.resources.branches_state_elsewhere)}</p>}
        </section>;
      })}
      </div>
    </div>
  );
}

function FolderBranches({ projectId, resourceId, path, conversationId, taskId, onAskAgent }: BranchViewProps & { path: string; resourceId: string }) {
  const wsId = useWorkspaceId();
  const { t } = useT("projects");
  const qc = useQueryClient();
  const paths = useWorkspacePaths();
  const [asking, setAsking] = useState(false);
  const [selections, setSelections] = useState<Record<string, string>>({});
  const [bulkTarget, setBulkTarget] = useState("main");
  const [pushing, setPushing] = useState<LocalPushTarget | null>(null);
  const branches = useQuery({ queryKey: ["local-branches", path], queryFn: () => listLocalBranches(path), refetchOnMount: "always" });
  const deliveries = useQuery(projectResourceBranchIssuesOptions(wsId, projectId, resourceId));
  const issues = useQuery({ ...issueListOptions(wsId), enabled: !conversationId });
  const chats = useQuery({ ...chatSessionsOptions(wsId), enabled: !conversationId });
  const refresh = () => qc.invalidateQueries({ queryKey: ["local-branches", path] });
  const push = async (source: LocalBranch, destination: LocalPushTarget) => {
    if (pushing || !source.commit || destination.pushed || !destination.remote || !destination.destination) return;
    setPushing(destination);
    try {
      const result = await pushLocalBranch(path, source.branch, source.commit, destination);
      if (result.ok) toast.success(t(($) => $.resources.branch_pushed_to, { remote: destination.remote + "/" + destination.destination }));
      else if (result.reason === "hygiene_blocked") {
        toast.error(
          t(($) => $.resources.branch_push_blocked_hygiene, {
            paths: formatHygienePaths(result.hygiene?.auto_cleaned ?? []),
          }),
        );
      } else toast.error(result.reason === "stale_review" ? t(($) => $.resources.branches_stale) : t(($) => $.resources.branch_push_failed));
      await refresh();
    } finally {
      setPushing(null);
    }
  };
  if (branches.isPending) return conversationId ? null : <Spinner />;
  if (!branches.data?.ok) return conversationId ? null : <Button onClick={() => void refresh()}>{t(($) => $.access.retry)}</Button>;
  const rows = branches.data.branches.filter((row) => row.workspace_id === wsId && (!conversationId || (row.conversation_id === conversationId && (!row.task_id || row.task_id === taskId))));
  if (rows.length === 0) return conversationId ? null : <p className="text-caption text-muted-foreground">{t(($) => $.resources.branches_empty)}</p>;
  if (conversationId) {
    const activeBranches = new Set(deliveries.data?.filter((linked) => linked.status === "in_progress").map((linked) => linked.branch));
    return <ul className="space-y-2">{rows.map((row) => (
      <li key={row.branch}>
        <LocalBranchRow projectId={projectId} path={path} branch={row} mergeDisabled={deliveries.isPending || activeBranches.has(row.branch)}
          mergeHint={activeBranches.has(row.branch) ? t(($) => $.resources.branch_task_in_progress) : undefined} onMerged={refresh} askingAgent={asking}
          allowCreateTask={false}
          agentName={onAskAgent ? t(($) => $.resources.branch_agent) : undefined}
          onAskAgent={onAskAgent ? async (target, diagnostics) => {
            if (asking) return;
            setAsking(true);
            try { await onAskAgent(t(($) => $.resources.branch_resolve_prompt, { branch: row.branch, target }) + "\n\n" + diagnostics); }
            finally { setAsking(false); }
          } : undefined} />
      </li>
    ))}</ul>;
  }

  const merged = rows.filter((row) => row.state === "merged");
  const isPushed = (row: LocalBranch) => cardPushTarget(row, selections[row.branch] ?? "")?.pushed ?? (!selections[row.branch] && row.pushed);
  const pendingPushes = merged.flatMap((source) => source.push_targets?.filter((target) => !target.pushed)
    .map((destination) => ({ source, destination })) ?? []);
  const targetNames = [...new Set(merged.flatMap((row) => row.push_targets?.map((target) => target.branch) ?? []))];
  if (targetNames.length && !targetNames.includes("main") && merged.some((row) => row.targets?.includes("main"))) targetNames.unshift("main");
  const selected = targetNames.includes(bulkTarget) ? bulkTarget : targetNames[0];
  const matches = pendingPushes.filter(({ destination }) => destination.branch === selected);
  // Publishing the reviewed target tip covers every delivery already merged into it.
  const batch = matches[0];
  const groups = [
    { key: "pending", title: t(($) => $.resources.branch_group_pending), rows: rows.filter((row) => row.state === "pending") },
    { key: "check", title: t(($) => $.resources.branch_group_check), rows: rows.filter((row) => row.state === "missing" || row.state === "unknown") },
    { key: "merged", title: t(($) => $.resources.branch_group_merged), rows: merged.filter((row) => !isPushed(row)) },
    { key: "pushed", title: t(($) => $.resources.branch_group_pushed), rows: merged.filter(isPushed) },
  ];
  return <div className="space-y-6">{groups.filter((group) => group.rows.length > 0).map((group) => (
    <ObjectSection key={group.key} title={group.title} count={group.rows.length} collapsible
      action={group.key === "merged" && selected && <BranchPushControl branch={selected} destination={batch?.destination} targets={targetNames} scopeKey={path}
        count={matches.length} busy={pushing?.branch === selected} disabled={!!pushing} onSelect={setBulkTarget}
        onPush={() => { if (batch) void push(batch.source, batch.destination); }} />}>
      <ul className="space-y-3">
        {group.rows.sort((left, right) => (Date.parse(right.delivered_at ?? "") || 0) - (Date.parse(left.delivered_at ?? "") || 0)).map((row) => {
          const issue = issues.data?.find((item) => item.id === row.conversation_id && item.project_id === projectId);
          const chat = chats.data?.find((item) => item.id === row.conversation_id && item.project_id === projectId);
          const linked = deliveries.data?.filter((delivery) => delivery.branch === row.branch) ?? [];
          const related = issue && !linked.some((delivery) => delivery.id === issue.id) ? [...linked, issue] : linked;
          const source = chat ? { title: chat.title || row.branch, href: paths.chat() + "?session=" + encodeURIComponent(chat.id) } : undefined;
          return <li key={row.branch}>
            <ProjectBranchCard projectId={projectId} checkingIssues={deliveries.isPending}
              selection={{ selected: selections[row.branch] ?? "", select: (target) => setSelections((prev) => ({ ...prev, [row.branch]: target })) }}
              branch={row} path={path} issues={related} chat={source} onMerged={refresh} pushing={pushing} onPush={(destination) => void push(row, destination)}>
              {related.length > 0 && <RelatedBranchIssues issues={related} />}
            </ProjectBranchCard>
          </li>;
        })}
      </ul>
    </ObjectSection>
  ))}</div>;
}

function RelatedBranchIssues({ issues }: { issues: { id: string; identifier?: string | null; title: string; status: string; stage?: number | null; assignee_type?: string | null; assignee_id?: string | null }[] }) {
  const { t } = useT("projects");
  const paths = useWorkspacePaths();
  const { getActorName } = useActorName();
  const { t: ti } = useT("issues");
  const wsId = useWorkspaceId();
  const statuses = useIssueStatuses(wsId);
  const statusLabel = useStatusLabel(wsId);
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex items-center gap-1 rounded-sm py-1 text-caption text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
        <ChevronRight aria-hidden="true" className="size-3 transition-transform duration-150 group-aria-expanded:rotate-90 motion-reduce:transition-none" />
        {t(($) => $.resources.branch_related_issues)} ({issues.length})
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="pl-4">
          {issues.map((issue) => (
            <li key={issue.id}>
              <AppLink href={paths.issueDetail(issueRouteRef({ id: issue.id, identifier: issue.identifier }))} className="group/issue flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md px-2 py-2 text-caption hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring">
                <span className="flex min-w-0 flex-[1_1_13rem] items-baseline gap-2">
                  <span className="shrink-0 text-muted-foreground">{issue.identifier}</span>
                  <span className="min-w-0 break-words font-medium group-hover/issue:underline">{issue.title}</span>
                </span>
                <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
                  {issue.assignee_type && issue.assignee_id && (
                    <span className="inline-flex items-center gap-1.5">
                      <ActorAvatar actorType={issue.assignee_type} actorId={issue.assignee_id} size="xs" profileLink={false} />
                      {getActorName(issue.assignee_type, issue.assignee_id)}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1">
                    <StatusIcon status={issue.status} category={statuses.categoryOf(issue.status)} color={statuses.colorOf(issue.status)} icon={statuses.iconOf(issue.status)} className="size-3.5 shrink-0" />
                    {statusLabel(issue.status)}
                  </span>
                  {issue.stage != null && (
                    <span className="inline-flex items-center gap-1"><Milestone className="size-3.5 shrink-0" aria-hidden="true" />{ti(($) => $.stage.value, { n: issue.stage })}</span>
                  )}
                </span>
              </AppLink>
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}
