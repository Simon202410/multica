"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MERGED_BRANCH_LOOKUP_MAX, mergedPullRequestBranchesOptions } from "@multica/core/github";
import { projectResourcesOptions, projectResourceBranchIssuesOptions, useUpdateProjectResource } from "@multica/core/projects";
import { useLocalDaemonStatus } from "../../platform/use-local-daemon-status";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueTasksOptions } from "@multica/core/issues/queries";
import type { AgentTask, LocalDirectoryResourceRef, MergedPullRequestBranch } from "@multica/core/types";
import { useT } from "../../i18n";
import { canInspectLocalBranches, listLocalBranches, pushLocalBranch } from "../../platform/local-branches";
import { LocalBranchRow, type LocalBranchRowBranch } from "../../common/local-branch-row";
import {
  resolveBranchAgent,
  useAskAgentOnIssue,
  type BranchConflictAgent,
} from "../../common/branch-conflict-handoff";
import { useActorName } from "@multica/core/workspace/hooks";
import { Bot, Circle, CircleInsetFilled, GitBranch, RefreshCw, Upload } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { cn } from "@multica/ui/lib/utils";
import { toast } from "sonner";
import { IssueSidebarCollapsible, IssueSidebarSectionHeader } from "./issue-sidebar-section";

/** One branch this issue's runs left in a folder, waiting to be merged. */
export interface IssueDeliveredBranch {
  branch: string;
  /** The folder the branch lives in — a path on the machine that ran the task. */
  path: string;
  deliveredAt: string;
  agentId?: string;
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
      byBranch.set(key, {
        branch,
        path,
        deliveredAt: task.created_at,
        agentId: task.agent_id?.trim() || undefined,
      });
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
  const { t: tp } = useT("projects");
  const wsId = useWorkspaceId();
  const qc = useQueryClient();
  const { getActorName } = useActorName();
  const { askAgent, askingBranch } = useAskAgentOnIssue(issueId);
  const [open, setOpen] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [pushConflict, setPushConflict] = useState<{
    sourceBranch: string;
    sourceCommit: string;
    targetBranch: string;
    targetCommit: string;
    agentId?: string;
    reason: string;
    message?: string;
  } | null>(null);
  const { data: tasks } = useQuery(issueTasksOptions(issueId));
  const rows = useMemo(() => deliveredBranches(tasks), [tasks]);
  const { daemonId } = useLocalDaemonStatus();
  const resources = useQuery({ ...projectResourcesOptions(wsId, projectId ?? ""), enabled: !!projectId && rows.length > 0 && canInspectLocalBranches() });
  const folder = resources.data?.find((resource) => resource.resource_type === "local_directory" && "daemon_id" in resource.resource_ref && resource.resource_ref.daemon_id === daemonId);
  const folderRef = folder?.resource_type === "local_directory"
    ? folder.resource_ref as LocalDirectoryResourceRef
    : undefined;
  const folderPath = folderRef && typeof folderRef.local_path === "string"
      ? folderRef.local_path
      : undefined;
  const updateResource = useUpdateProjectResource(wsId, projectId ?? "");
  const worktreeAutoMerge = folderRef?.execution_mode === "worktree";
  const persistedAutoMergeEnabled = worktreeAutoMerge && folderRef.auto_merge !== false;
  const [autoMergeOverride, setAutoMergeOverride] = useState<boolean | null>(null);
  useEffect(() => {
    setAutoMergeOverride(null);
  }, [folder?.id, folderRef?.auto_merge, folderRef?.execution_mode]);
  const autoMergeEnabled = autoMergeOverride ?? persistedAutoMergeEnabled;
  const AutoMergeIcon = autoMergeEnabled ? CircleInsetFilled : Circle;
  const setAutoMerge = async (checked: boolean) => {
    if (!folder || !folderRef || !worktreeAutoMerge) return;
    setAutoMergeOverride(checked);
    try {
      await updateResource.mutateAsync({
        resourceId: folder.id,
        data: { resource_ref: { ...folderRef, auto_merge: checked } },
      });
    } catch {
      setAutoMergeOverride(autoMergeEnabled);
      toast.error(t(($) => $.detail.git_auto_merge_update_failed));
    }
  };
  const localBranches = useQuery({
    queryKey: ["local-branches", folderPath],
    queryFn: () => listLocalBranches(folderPath!),
    enabled: !!folderPath && canInspectLocalBranches(),
    staleTime: 30_000,
  });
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

  const localForShown = localBranches.data?.ok
    ? localBranches.data.branches.filter((branch) => shown.some((row) => row.branch === branch.branch))
    : [];
  const pendingCount = localForShown.filter((branch) => branch.state === "pending").length;
  const currentBranches = [...new Set(localForShown.map((branch) => branch.target).filter(Boolean))];
  const pendingPush = worktreeAutoMerge
    ? localForShown
        .filter((branch) => branch.state === "merged")
        .flatMap((source) => {
          const targetName = source.merged_into ?? source.merged_targets?.[0];
          if (!targetName || !source.commit) return [];
          const target = source.push_targets?.find(
            (candidate) =>
              candidate.branch === targetName &&
              !candidate.pushed &&
              !!candidate.remote &&
              !!candidate.destination,
          );
          return target ? [{ source, target, commit: source.commit }] : [];
        })[0]
    : undefined;
  const pushConflictAgent = pushConflict
    ? resolveBranchAgent(
        { type: assigneeType, id: assigneeId },
        pushConflict.agentId,
        undefined,
        getActorName,
      )
    : null;

  // One folder needs no label; several do, or the branches blur together.
  const showFolder = new Set(rows.map((row) => row.path)).size > 1;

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

  const pushMergedBranch = async () => {
    if (!pendingPush || !folderPath || pushing) return;
    setPushing(true);
    setPushConflict(null);
    try {
      const result = await pushLocalBranch(
        folderPath,
        pendingPush.source.branch,
        pendingPush.commit,
        pendingPush.target,
      );
      if (result.ok) {
        toast.success(
          tp(($) => $.resources.branch_pushed_to, {
            remote: `${pendingPush.target.remote}/${pendingPush.target.destination}`,
          }),
        );
      } else if (result.reason === "stale_review" || result.reason === "push_failed") {
        setPushConflict({
          sourceBranch: pendingPush.source.branch,
          sourceCommit: pendingPush.commit,
          targetBranch: pendingPush.target.branch,
          targetCommit: pendingPush.target.commit,
          agentId: pendingPush.source.agent_id,
          reason: result.reason,
          message: result.message,
        });
      } else {
        toast.error(tp(($) => $.resources.branch_push_failed));
      }
      await refresh();
    } finally {
      setPushing(false);
    }
  };

  const askAgentToResolvePush = () => {
    if (!pushConflict || !pushConflictAgent) return;
    askAgent(
      pushConflictAgent,
      pushConflict.sourceBranch,
      pushConflict.targetBranch,
      [
        `${pushConflict.sourceBranch} @ ${pushConflict.sourceCommit} → ${pushConflict.targetBranch} @ ${pushConflict.targetCommit}`,
        pushConflict.reason,
        pushConflict.message,
      ].filter(Boolean).join("\n"),
      t(($) => $.detail.git_push_conflict_instruction, {
        branch: pushConflict.sourceBranch,
        target: pushConflict.targetBranch,
      }),
    );
  };

  return (
    <div>
      <IssueSidebarSectionHeader
        title={t(($) => $.detail.section_git_management)}
        open={open}
        onOpenChange={setOpen}
        count={shown.length}
        countWhenOpen
        status={(
          <div className="flex min-w-0 items-center gap-2 text-micro text-muted-foreground" title={t(($) => $.detail.git_management_status)}>
            {pendingCount > 0 && <span className="text-warning">{t(($) => $.detail.git_pending_count, { count: pendingCount })}</span>}
            {currentBranches.length > 0 && (
              <span className="inline-flex min-w-0 items-center gap-1">
                <GitBranch className="size-3 shrink-0" aria-hidden="true" />
                <span className="max-w-24 truncate font-mono">{currentBranches.join(", ")}</span>
              </span>
            )}
          </div>
        )}
        actions={
          <>
            {worktreeAutoMerge && (
              <button
                type="button"
                role="checkbox"
                aria-checked={autoMergeEnabled}
                aria-label={t(($) => $.detail.git_auto_merge)}
                disabled={updateResource.isPending}
                onClick={() => void setAutoMerge(!autoMergeEnabled)}
                className="group inline-flex shrink-0 items-center gap-1 rounded-sm text-label text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <AutoMergeIcon aria-hidden="true" className={cn("size-3 shrink-0", autoMergeEnabled ? "text-foreground" : "text-muted-foreground")} />
                <span>{t(($) => $.detail.git_auto_merge)}</span>
              </button>
            )}
            {pendingPush && (
              <Button
                type="button"
                size="xs"
                variant="secondary"
                aria-label={tp(($) => $.resources.branch_push_to, { remote: pendingPush.target.branch })}
                aria-busy={pushing || undefined}
                disabled={pushing}
                onClick={() => void pushMergedBranch()}
              >
                {pushing ? <Spinner className="size-3.5" aria-hidden="true" /> : <Upload className="size-3.5" aria-hidden="true" />}
                <span>{tp(($) => $.resources.branch_push_to, { remote: pendingPush.target.branch })}</span>
              </Button>
            )}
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
          </>
        }
      />
      {pushConflict && (
        <div className="mx-2 mb-1 flex flex-col gap-1 rounded-md border border-warning/30 bg-warning/5 px-2.5 py-2">
          <p role="alert" className="text-micro text-warning">{t(($) => $.detail.git_push_conflict)}</p>
          {pushConflictAgent && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="self-start"
              disabled={askingBranch === pushConflict.sourceBranch}
              aria-busy={askingBranch === pushConflict.sourceBranch || undefined}
              onClick={askAgentToResolvePush}
            >
              {askingBranch === pushConflict.sourceBranch ? <Spinner className="size-3" aria-hidden="true" /> : <Bot aria-hidden="true" />}
              {tp(($) => $.resources.branches_ask_agent, { name: pushConflictAgent.name })}
            </Button>
          )}
        </div>
      )}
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
                assigneeType={assigneeType}
                assigneeId={assigneeId}
                getActorName={getActorName}
                askingAgent={askingBranch === row.branch}
                issueId={issueId}
                resultTaskId={resultTaskId}
                onAskAgent={(resolvedAgent, target, diagnostics) => askAgent(resolvedAgent, row.branch, target, diagnostics)}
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
  assigneeType,
  assigneeId,
  getActorName,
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
  assigneeType?: string | null;
  assigneeId?: string | null;
  getActorName: (type: string, id: string) => string;
  askingAgent?: boolean;
  onAskAgent: (agent: BranchConflictAgent, target: string, diagnostics: string) => void;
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

  const resolvedAgent = resolveBranchAgent(
    { type: assigneeType, id: assigneeId },
    branch?.agent_id ?? row.agentId,
    undefined,
    getActorName,
  );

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
      agentName={resolvedAgent?.name}
      askingAgent={askingAgent}
      onAskAgent={resolvedAgent ? (target, diagnostics) => onAskAgent(resolvedAgent, target, diagnostics) : undefined}
      allowCreateTask={false}
    />
  );
}

/** The last segment of a path, for the one line that names a folder. */
function folderName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}
