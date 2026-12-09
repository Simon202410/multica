"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Copy } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { copyText } from "@multica/ui/lib/clipboard";
import type { MergedPullRequestBranch } from "@multica/core/types";
import { useT } from "../i18n";
import {
  mergeLocalBranch,
  type LocalBranchState,
} from "../platform/local-branches";

/**
 * The state a row can show. `unavailable` is not a git answer: the folder the
 * branch lives in is not on this computer, so nothing local knows.
 */
export type LocalBranchRowState = LocalBranchState | "unavailable";

export interface LocalBranchRowBranch {
  branch: string;
  /** Absent when nothing local can be asked — the web app has no filesystem. */
  state?: LocalBranchRowState;
}

/**
 * One delivered branch: its name, where it stands, and the two things a member
 * can do about it — copy the merge command, or merge it here.
 *
 * Shared by the project resource row (a folder's branches) and the issue sidebar
 * (one issue's branches), which is why the state arrives as a prop instead of
 * being asked for here: each caller already knows where to look. The wording
 * lives in the `projects` namespace for the same reason — one place to change a
 * merge failure that reads badly.
 */
export function LocalBranchRow({
  path,
  branch,
  upstream,
  onMerged,
}: {
  /** The folder holding the branch, as this computer sees it. */
  path: string;
  branch: LocalBranchRowBranch;
  /** The merged PR that already carried this branch upstream, when one exists. */
  upstream?: MergedPullRequestBranch;
  onMerged: () => void;
}) {
  const { t } = useT("projects");
  const [merging, setMerging] = useState(false);
  const [failure, setFailure] = useState<{ reason: string; message?: string } | null>(null);

  const copyMerge = async () => {
    // Enough to do it by hand; the button is the fast path, not the only one.
    if (await copyText(`git merge ${branch.branch}`)) {
      toast.success(t(($) => $.resources.branches_merge_copied));
    }
  };
  const merge = async () => {
    if (merging) return;
    setMerging(true);
    setFailure(null);
    try {
      const result = await mergeLocalBranch(path, branch.branch);
      if (result.ok) {
        onMerged();
        return;
      }
      setFailure({ reason: result.reason, message: result.message });
    } finally {
      setMerging(false);
    }
  };

  const mergeable = branch.state === "pending";

  return (
    <>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-mono text-caption">{branch.branch}</span>
        {branch.state && (
          <span className="shrink-0 text-micro text-muted-foreground">
            {branch.state === "pending"
              ? t(($) => $.resources.branches_state_pending)
              : branch.state === "unknown"
                ? t(($) => $.resources.branches_state_unknown)
                : branch.state === "unavailable"
                  ? t(($) => $.resources.branches_state_elsewhere)
                  : t(($) => $.resources.branches_state_missing)}
          </span>
        )}
        {!merging && (
          <>
            <IconButton
              label={t(($) => $.resources.branches_copy_merge, { branch: branch.branch })}
              size="icon-xs"
              className="text-muted-foreground"
              onClick={() => void copyMerge()}
            >
              <Copy />
            </IconButton>
            {mergeable && (
              <Button size="xs" variant="secondary" onClick={() => void merge()}>
                {t(($) => $.resources.branches_merge)}
              </Button>
            )}
          </>
        )}
        {merging && (
          <span className="flex shrink-0 items-center gap-1 text-micro text-muted-foreground">
            <Spinner className="size-3" aria-hidden="true" />
            {t(($) => $.resources.branches_merging)}
          </span>
        )}
      </div>
      {upstream && branch.state !== "merged" && (
        upstream.html_url ? (
          <a
            href={upstream.html_url}
            target="_blank"
            rel="noreferrer noopener"
            title={upstream.title}
            className="truncate text-micro text-muted-foreground underline-offset-2 hover:underline"
          >
            {t(($) => $.resources.branches_upstream_merged, { number: upstream.number })}
          </a>
        ) : (
          // A mirrored PR without a URL still says the work landed upstream; a
          // link to nowhere would look broken instead.
          <span className="truncate text-micro text-muted-foreground">
            {t(($) => $.resources.branches_upstream_merged, { number: upstream.number })}
          </span>
        )
      )}
      {failure && <BranchMergeFailure failure={failure} />}
    </>
  );
}

/**
 * Why a merge did not happen, in words the member can act on.
 *
 * The reasons are a closed set the CLI reports; anything else falls back to the
 * message git produced, because a failure nobody can explain is still better than
 * a spinner that never stops.
 */
function BranchMergeFailure({ failure }: { failure: { reason: string; message?: string } }) {
  const { t } = useT("projects");
  const text = (() => {
    switch (failure.reason) {
      case "dirty_tree":
        return t(($) => $.resources.branches_merge_failed_dirty);
      case "detached_head":
        return t(($) => $.resources.branches_merge_failed_detached);
      case "conflict":
        return t(($) => $.resources.branches_merge_failed_conflict);
      case "branch_missing":
        return t(($) => $.resources.branches_merge_failed_missing);
      case "busy":
        return t(($) => $.resources.branches_merge_failed_busy);
      case "rollback_failed":
        return t(($) => $.resources.branches_merge_failed_rollback);
      case "path_unavailable":
        return t(($) => $.resources.branches_merge_failed_path);
      default:
        return failure.message || t(($) => $.resources.branches_merge_failed_unknown);
    }
  })();
  return <p className="text-micro text-destructive">{text}</p>;
}
