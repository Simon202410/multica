"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MERGED_BRANCH_LOOKUP_MAX, mergedPullRequestBranchesOptions } from "@multica/core/github";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueTasksOptions } from "@multica/core/issues/queries";
import type { AgentTask, MergedPullRequestBranch } from "@multica/core/types";
import { useT } from "../../i18n";
import { canInspectLocalBranches, listLocalBranches } from "../../platform/local-branches";
import { LocalBranchRow, type LocalBranchRowBranch } from "../../common/local-branch-row";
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
    const existing = byBranch.get(branch);
    // The same branch can be delivered more than once; the row is one per
    // branch, dated by the last run that landed on it.
    if (!existing || task.created_at > existing.deliveredAt) {
      byBranch.set(branch, { branch, path, deliveredAt: task.created_at });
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
export function IssueBranchesSection({ issueId }: { issueId: string }) {
  const { t } = useT("issues");
  const wsId = useWorkspaceId();
  const qc = useQueryClient();
  const [open, setOpen] = useState(true);
  const { data: tasks } = useQuery(issueTasksOptions(issueId));
  const rows = useMemo(() => deliveredBranches(tasks), [tasks]);
  // Work can land upstream before anyone merges locally; the merged PR is the
  // only thing that says so, and it is one name lookup for the whole section.
  const { data: upstreamMerged } = useQuery(
    mergedPullRequestBranchesOptions(
      wsId,
      rows.slice(0, MERGED_BRANCH_LOOKUP_MAX).map((row) => row.branch),
    ),
  );
  if (rows.length === 0) return null;

  // One folder needs no label; several do, or the branches blur together.
  const showFolder = new Set(rows.map((row) => row.path)).size > 1;

  return (
    <div>
      <IssueSidebarSectionHeader
        title={t(($) => $.detail.section_branches)}
        open={open}
        onOpenChange={setOpen}
        count={rows.length}
        countWhenOpen
      />
      <IssueSidebarCollapsible open={open}>
        <ul className="flex flex-col gap-0.5 pb-1">
          {rows.map((row) => (
            <li key={row.branch} className="flex min-w-0 flex-col">
              {showFolder && (
                <span
                  className="truncate pt-1 pr-2 pl-[30px] text-micro text-muted-foreground"
                  title={row.path}
                >
                  {folderName(row.path)}
                </span>
              )}
              <IssueBranchRow
                row={row}
                upstream={upstreamMerged?.[row.branch]}
                onMerged={() => qc.invalidateQueries({ queryKey: ["local-branches", row.path] })}
              />
            </li>
          ))}
        </ul>
      </IssueSidebarCollapsible>
    </div>
  );
}

function IssueBranchRow({
  row,
  upstream,
  onMerged,
}: {
  row: IssueDeliveredBranch;
  upstream?: MergedPullRequestBranch;
  onMerged: () => void;
}) {
  const { data: branch } = useQuery({
    queryKey: ["local-branches", row.path],
    queryFn: () => listLocalBranches(row.path),
    // Same key as the project resource row: one git process answers both.
    enabled: canInspectLocalBranches(),
    select: (result): LocalBranchRowBranch => {
      if (!result.ok) return { branch: row.branch, state: "unavailable" };
      return result.branches.find((b) => b.branch === row.branch) ?? { branch: row.branch, state: "missing" };
    },
    staleTime: 30_000,
  });

  return (
    <LocalBranchRow
      path={row.path}
      branch={branch ?? { branch: row.branch }}
      upstream={upstream}
      onMerged={onMerged}
    />
  );
}

/** The last segment of a path, for the one line that names a folder. */
function folderName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}
