"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { MERGED_BRANCH_LOOKUP_MAX, mergedPullRequestBranchesOptions } from "@multica/core/github";
import { projectResourcesOptions, projectResourceBranchIssuesOptions } from "@multica/core/projects";
import { useLocalDaemonStatus } from "../../platform/use-local-daemon-status";
import { useWorkspaceId } from "@multica/core/hooks";
import { useCreateComment } from "@multica/core/issues/mutations";
import { issueTasksOptions } from "@multica/core/issues/queries";
import type { AgentTask, MergedPullRequestBranch } from "@multica/core/types";
import { useT } from "../../i18n";
import { canInspectLocalBranches, listLocalBranches } from "../../platform/local-branches";
import { LocalBranchRow, type LocalBranchRowBranch } from "../../common/local-branch-row";
import { escapeMarkdownLabel } from "../../editor/utils/escape-markdown-label";
import { useActorName } from "@multica/core/workspace/hooks";
import { RefreshCw } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { cn } from "@multica/ui/lib/utils";
import { IssueSidebarCollapsible, IssueSidebarSectionHeader } from "./issue-sidebar-section";

/** One branch this issue's runs left in a folder, waiting to be merged. */
export interface IssueDeliveredBranch {
  branch: string;
  /** The folder the branch lives in — a path on the machine that ran the task. */
  path: string;
  deliveredAt: string;
}

/**
 * The branches this issue's runs handed to a folder, newest delivery first.
 *
 * Worktree runs report the branch they landed on, and `durable_work_dir` is the
 * folder that branch belongs to (the disposable checkout is already gone). An
 * in-place run edited the folder directly and has neither: there is no branch of
 * its own to merge, so nothing here to show.
 */
export function deliveredBranches(
  tasks: readonly AgentTask[] | undefined,
): IssueDeliveredBranch[] {
  const byBranch = new Map<string, IssueDeliveredBranch>();
  for (const task of tasks ?? []) {
    const branch = task.branch_name?.trim();
    const path = task.durable_work_dir?.trim() || task.work_dir?.trim() || "";
    if (!branch || !path) continue;
    const key = JSON.stringify([path, branch]);
    const existing = byBranch.get(key);
    // The same branch can be delivered more than once; the row is one per
    // branch, dated by the last run that landed on it.
    if (!existing || task.created_at > existing.deliveredAt) {
      byBranch.set(key, { branch, path, deliveredAt: task.created_at });
    }
  }
  return [...byBranch.values()].sort((a, b) => (a.deliveredAt < b.deliveredAt ? 1 : -1));
}

/**
 * The issue sidebar's Branches section: what each run delivered, and whether it
 * has been merged into the folder since.
 *
 * The branch names come with the issue's runs, so they show on every client; the
 * state and the merge button need the folder itself and therefore only appear on
 * the computer holding it. That split is the point of the section: a forgotten
 * merge is invisible exactly where nobody looks, and this is where people look.
 */
export function IssueBranchesSection({
  issueId,
  issueStatus,
  projectId,
  resultTaskId,
  onComplete,
  assigneeType,
  assigneeId,
}: {
  issueId: string;
  issueStatus?: string;
  projectId?: string | null;
  resultTaskId?: string;
  onComplete?: () => void;
  /** Who the issue is assigned to; only an agent or squad can be asked to merge. */
  assigneeType?: string | null;
  assigneeId?: string | null;
}) {
  const { t } = useT("issues");
  const wsId = useWorkspaceId();
  const qc = useQueryClient();
  const { getActorName } = useActorName();
  const createComment = useCreateComment(issueId);
  const [open, setOpen] = useState(true);
  const [asking, setAsking] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const { data: tasks } = useQuery(issueTasksOptions(issueId));
  const rows = useMemo(() => deliveredBranches(tasks), [tasks]);
  const { daemonId } = useLocalDaemonStatus();
  const resources = useQuery({ ...projectResourcesOptions(wsId, projectId ?? ""), enabled: !!projectId && rows.length > 0 && canInspectLocalBranches() });
  const folder = resources.data?.find((resource) => resource.resource_type === "local_directory" && "daemon_id" in resource.resource_ref && resource.resource_ref.daemon_id === daemonId);
  const folderPath = folder && "local_path" in folder.resource_ref ? folder.resource_ref.local_path : undefined;
  const deliveries = useQuery({ ...projectResourceBranchIssuesOptions(wsId, projectId ?? "", folder?.id ?? ""), enabled: !!folder });
  // Work can land upstream before anyone merges locally; the merged PR is the
  // only thing that says so, and it is one name lookup for the whole section.
  const { data: upstreamMerged } = useQuery(
    mergedPullRequestBranchesOptions(
      wsId,
      rows.slice(0, MERGED_BRANCH_LOOKUP_MAX).map((row) => row.branch),
    ),
  );
  // A run that just finished may have moved a branch, and a merge done in a
  // terminal never announces itself. Ask git again when the runs change, and on
  // request: nothing here polls, because every answer is a git process.
  const deliverySignature = useMemo(
    () => (tasks ?? []).map((task) => `${task.branch_name ?? ""}:${task.status}`).join("|"),
    [tasks],
  );
  const lastSignature = useRef(deliverySignature);
  useEffect(() => {
    if (lastSignature.current === deliverySignature) return;
    lastSignature.current = deliverySignature;
    if (!canInspectLocalBranches()) return;
    void qc.invalidateQueries({ queryKey: ["local-branches"] });
  }, [deliverySignature, qc]);

  const resultTask = resultTaskId && tasks?.find((task) => task.id === resultTaskId);
  const shown = resultTaskId ? rows.filter((row) => resultTask && row.branch === resultTask.branch_name && row.path === (resultTask.durable_work_dir || resultTask.work_dir) && row.deliveredAt === resultTask.created_at) : rows;
  if (!shown.length) return null;

  // One folder needs no label; several do, or the branches blur together.
  const showFolder = new Set(rows.map((row) => row.path)).size > 1;

  // Resolving a merge is work for whoever is assigned; a human assignee or an
  // unassigned issue has nobody to ask, so the offer stays hidden.
  const agent =
    assigneeId && (assigneeType === "agent" || assigneeType === "squad")
      ? { type: assigneeType, id: assigneeId, name: getActorName(assigneeType, assigneeId) }
      : null;

  const refresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["local-branches"] }),
        qc.invalidateQueries({ queryKey: ["github", "pull-requests", "merged-branches"] }),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const askAgent = (branch: string, target: string, diagnostics: string) => {
    if (!agent || asking) return;
    setAsking(branch);
    const mention = `[@${escapeMarkdownLabel(agent.name)}](mention://${agent.type}/${agent.id})`;
    createComment.mutate(
      {
        content: `${mention}
${t(($) => $.detail.branches_agent_instruction, { branch, target })}

${diagnostics}`,
      },
      {
        onSuccess: () => {
          toast.success(t(($) => $.detail.branches_agent_asked, { name: agent.name }));
        },
        onError: (error) => {
          toast.error(t(($) => $.detail.branches_agent_ask_failed), {
            description: error instanceof Error ? error.message : undefined,
          });
        },
        onSettled: () => setAsking(null),
      },
    );
  };

  return (
    <div>
      <IssueSidebarSectionHeader
        title={t(($) => $.detail.section_branches)}
        open={open}
        onOpenChange={setOpen}
        count={shown.length}
        countWhenOpen
        actions={
          <IconButton
            label={t(($) => $.detail.branches_refresh)}
            size="icon-xs"
            className="text-muted-foreground"
            disabled={refreshing}
            aria-busy={refreshing || undefined}
            onClick={() => void refresh()}
          >
            <RefreshCw
              aria-hidden="true"
              className={cn(refreshing && "animate-spin motion-reduce:animate-none")}
            />
          </IconButton>
        }
      />
      <IssueSidebarCollapsible open={open}>
        <ul className="flex flex-col gap-0.5 pb-1">
          {shown.map((row) => (
            <li key={JSON.stringify([row.path, row.branch])} className="flex min-w-0 flex-col">
              {showFolder && (
                <span
                  className="truncate pt-1 pr-2 pl-[30px] text-micro text-muted-foreground"
                  title={row.path}
                >
                  {folderName(row.path)}
                </span>
              )}
              <IssueBranchRow
                projectId={projectId}
                onComplete={rows.length === 1 ? onComplete : undefined}
                inProgress={issueStatus === "in_progress" || (row.path === folderPath && !!deliveries.data?.some((linked) => linked.branch === row.branch && linked.status === "in_progress"))}
                checkingIssues={!!projectId && (resources.isPending || (row.path === folderPath && deliveries.isPending))}
                row={row}
                upstream={upstreamMerged?.[row.branch]}
                onMerged={() => qc.invalidateQueries({ queryKey: ["local-branches", row.path] })}
                agentName={agent?.name}
                askingAgent={asking === row.branch}
                issueId={issueId}
                resultTaskId={resultTaskId}
                onAskAgent={agent ? (target, diagnostics) => askAgent(row.branch, target, diagnostics) : undefined}
              />
            </li>
          ))}
        </ul>
      </IssueSidebarCollapsible>
    </div>
  );
}

function IssueBranchRow({
  projectId,
  checkingIssues,
  inProgress,
  issueId,
  resultTaskId,
  onComplete,
  row,
  upstream,
  onMerged,
  agentName,
  askingAgent,
  onAskAgent,
}: {
  issueId: string;
  resultTaskId?: string;
  checkingIssues: boolean;
  projectId?: string | null;
  inProgress: boolean;
  row: IssueDeliveredBranch;
  onComplete?: () => void;
  upstream?: MergedPullRequestBranch;
  onMerged: () => void;
  /** Who would resolve a merge this computer cannot finish, when anyone can. */
  agentName?: string;
  askingAgent?: boolean;
  onAskAgent?: (target: string, diagnostics: string) => void;
}) {
  const wsId = useWorkspaceId();
  const { t } = useT("projects");
  const { data: branch } = useQuery({
    queryKey: ["local-branches", row.path],
    queryFn: () => listLocalBranches(row.path),
    // Same key as the project resource row: one git process answers both.
    enabled: canInspectLocalBranches(),
    select: (result): LocalBranchRowBranch => {
      if (!result.ok) return { branch: row.branch, state: "unavailable" };
      const local = result.branches.find((candidate) => candidate.branch === row.branch);
      if (!local) return { branch: row.branch, state: "missing" };
      if ((local.workspace_id && local.workspace_id !== wsId) || (local.conversation_id && local.conversation_id !== issueId)) return { branch: row.branch, state: "unavailable" };
      if (resultTaskId && local.task_id && local.task_id !== resultTaskId) return { branch: row.branch };
      return local;
    },
    staleTime: 30_000,
  });

  return (
    <LocalBranchRow
      projectId={projectId}
      mergeDisabled={inProgress || checkingIssues}
      mergeHint={inProgress ? t(($) => $.resources.branch_task_in_progress) : undefined}
      onComplete={onComplete}
      path={row.path}
      branch={branch ?? { branch: row.branch }}
      upstream={upstream}
      onMerged={onMerged}
      agentName={agentName}
      askingAgent={askingAgent}
      onAskAgent={onAskAgent}
    />
  );
}

/** The last segment of a path, for the one line that names a folder. */
function folderName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}
