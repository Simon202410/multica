"use client";

import { useState } from "react";
import { useModalStore } from "@multica/core/modals";
import { toast } from "sonner";
import { BranchTargetMenu, useBranchTarget } from "./local-branch-target";
import { Bot, ChevronRight, Copy } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { copyText } from "@multica/ui/lib/clipboard";
import { cn } from "@multica/ui/lib/utils";
import type { MergedPullRequestBranch } from "@multica/core/types";
import { useT } from "../i18n";
import {
  mergeLocalBranch,
  type LocalBranchFile,
  type LocalBranchHygieneReport,
  type LocalBranchMergeResult,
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
  target?: string;
  commit?: string;
  merged_into?: string;
  agent_id?: string;
  targets?: string[];
  target_commit?: string;
  merged_targets?: string[];
  /** What merging would bring in, against the branch it would land in. */
  files?: LocalBranchFile[];
  files_total?: number;
  additions?: number;
  deletions?: number;
  hygiene?: LocalBranchHygieneReport;
}

// A folder can hold dozens of files in the way; the sentence names a few and the
// count says how many are behind them.
const UNTRACKED_NAMED_MAX = 3;

// Status letters are git's, not ours: anyone reading a diff already knows them.
const FILE_STATUS: Record<string, { letter: string; tone: string }> = {
  added: { letter: "A", tone: "text-success" },
  modified: { letter: "M", tone: "text-muted-foreground" },
  deleted: { letter: "D", tone: "text-destructive" },
  renamed: { letter: "R", tone: "text-muted-foreground" },
  other: { letter: "?", tone: "text-muted-foreground" },
};

type FailedMerge = Extract<LocalBranchMergeResult, { ok: false }> & {
  source: string;
  target: string;
  sourceCommit: string;
  targetCommit?: string;
};

function mergeDiagnostics(failure: FailedMerge) {
  return [
    failure.source + " @ " + failure.sourceCommit + " → " + failure.target + (failure.targetCommit ? " @ " + failure.targetCommit : ""),
    failure.reason,
    failure.message,
    failure.error !== failure.message ? failure.error : undefined,
    ...(failure.paths ?? []),
  ].filter(Boolean).join("\n");
}

export function useLocalBranchActions(
  path: string,
  branch: LocalBranchRowBranch,
  onMerged: () => void,
  onComplete?: () => void,
  mergeDisabled = false,
  taskTitle?: string,
) {
  const { t } = useT("projects");
  const [merging, setMerging] = useState(false);
  const [failure, setFailure] = useState<FailedMerge | null>(null);

  const copyMerge = async () => {
    // Enough to do it by hand; the button is the fast path, not the only one.
    const quote = (name: string) => "'" + name.replaceAll("'", "'\\''") + "'";
    const command = branch.target_commit && branch.target ? `git switch -- ${quote(branch.target)} && git merge -- ${quote(branch.branch)}` : `git merge ${branch.branch}`;
    if (await copyText(command)) {
      toast.success(t(($) => $.resources.branches_merge_copied));
    }
  };

  const merge = async (complete = false) => {
    if (mergeDisabled || merging || !branch.target || !branch.commit) return;
    setMerging(true);
    setFailure(null);
    try {
      const result = taskTitle
        ? await mergeLocalBranch(path, branch.branch, branch.target, branch.commit, branch.target_commit, taskTitle)
        : branch.target_commit
          ? await mergeLocalBranch(path, branch.branch, branch.target, branch.commit, branch.target_commit)
          : await mergeLocalBranch(path, branch.branch, branch.target, branch.commit);
      if (result.ok) {
        onMerged();
        if (complete && result.reason !== "merged_stash_conflict") onComplete?.();
        if (result.reason === "merged_stash_conflict") {
          // The branch is in, so this is not a failure — but the member's own
          // edits are sitting in a conflict now, and a row that simply vanished
          // would never say so.
          toast.warning(t(($) => $.resources.branches_merged_edits_conflict), {
            description: result.message,
          });
        } else if (result.reason === "merged_cleaned_untracked") {
          // The folder already held these files untracked, byte for byte what the
          // branch brings; they were removed so the merge could land, and the
          // content is now tracked. Say so rather than reporting a plain merge.
          toast.info(t(($) => $.resources.branches_merged_cleaned), {
            description: result.message,
          });
        } else if (result.reason === "already_merged") {
          toast.success(t(($) => $.resources.branches_merged_already));
        } else if (result.hygiene?.uncertain?.length) {
          const uncertainPaths = formatHygienePaths(result.hygiene.uncertain);
          toast.warning(t(($) => $.resources.branches_merged_hygiene_uncertain_toast, { branch: branch.branch }), {
            description: result.hygiene.backup_ref
              ? t(($) => $.resources.branches_hygiene_merged_uncertain_saved, {
                  ref: result.hygiene.backup_ref,
                  paths: uncertainPaths,
                })
              : t(($) => $.resources.branches_hygiene_merged_uncertain_working, { paths: uncertainPaths }),
          });
        } else if (result.hygiene?.gitignore_added?.length || result.hygiene?.auto_cleaned?.length) {
          const description = result.hygiene.gitignore_added?.length
            ? t(($) => $.resources.branches_merged_hygiene_cleaned, {
                paths: result.hygiene.gitignore_added.join(", "),
              })
            : t(($) => $.resources.branches_merged_hygiene_excluded, {
                paths: formatHygienePaths(result.hygiene.auto_cleaned ?? []),
              });
          toast.success(t(($) => $.resources.branches_merged, { branch: branch.branch }), { description });
        } else {
          toast.success(t(($) => $.resources.branches_merged, { branch: branch.branch }));
        }
        return;
      }
      if (result.reason === "stale_review") onMerged();
      setFailure({ ...result, source: branch.branch, target: branch.target, sourceCommit: branch.commit, targetCommit: branch.target_commit });
    } finally {
      setMerging(false);
    }
  };
  const currentFailure = failure?.source === branch.branch && failure.target === branch.target && failure.sourceCommit === branch.commit ? failure : null;
  return { merge, merging, failure: currentFailure, copyMerge };
}

/**
 * One delivered branch: its name, what it changes, where it stands, and the two
 * things a member can do about it — copy the merge command, or merge it here.
 *
 * Shared by the project resource row (a folder's branches) and the issue sidebar
 * (one issue's branches), which is why the state arrives as a prop instead of
 * being asked for here: each caller already knows where to look. The wording
 * lives in the `projects` namespace for the same reason — one place to change a
 * merge explanation that reads badly.
 *
 */
export function LocalBranchRow({
  projectId,
  path,
  branch: delivered,
  upstream,
  onMerged,
  onComplete,
  mergeDisabled = false,
  mergeHint,
  agentName,
  askingAgent = false,
  onAskAgent,
  allowCreateTask = true,
}: {
  projectId?: string | null;
  /** The folder holding the branch, as this computer sees it. */
  path: string;
  branch: LocalBranchRowBranch;
  /** The merged PR that already carried this branch upstream, when one exists. */
  upstream?: MergedPullRequestBranch;
  onMerged: () => void;
  onComplete?: () => void;
  mergeDisabled?: boolean;
  mergeHint?: string;
  /** Who could resolve a merge this computer cannot finish, when anyone can. */
  agentName?: string;
  askingAgent?: boolean;
  onAskAgent?: (target: string, diagnostics: string) => void;
  /**
   * Whether to fall back to creating a standalone issue when no owning issue or
   * conversation handler (`onAskAgent`) is available.
   */
  allowCreateTask?: boolean;
}) {
  const { t } = useT("projects");
  const [open, setOpen] = useState(false);
  const choice = useBranchTarget(path, delivered);
  const { branch } = choice;
  mergeDisabled ||= choice.waiting;
  const { merge, merging, failure, copyMerge } = useLocalBranchActions(path, branch, onMerged, onComplete, mergeDisabled);
  const files = branch.files ?? [];
  const fileCount = branch.files_total ?? files.length;
  const additions = branch.additions ?? 0;
  const deletions = branch.deletions ?? 0;
  const mergedLabel = t(($) => $.resources.branch_merged_into, { branch: choice.mergedTargets.join(", ") || branch.merged_into || branch.branch });
  const mergedPicker = branch.state === "merged" && delivered.targets?.some((name) => name !== branch.branch);
  const mergeable = branch.state === "pending" && !!branch.target && !!branch.commit && (!upstream || !!choice.selected);


  return (
    <div className="group/branch-row flex flex-col gap-0.5 rounded-md px-2 py-1.5 transition-colors hover:bg-accent/50">
      <div className="flex min-h-5 flex-wrap items-center gap-1.5">
        <button
          type="button"
          aria-expanded={open}
          aria-label={
            fileCount > 0
              ? t(($) => $.resources.branches_files_toggle, { count: fileCount })
              : undefined
          }
          disabled={fileCount === 0}
          onClick={() => setOpen((value) => !value)}
          className="flex size-4 shrink-0 items-center justify-center rounded-sm text-faint-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:invisible"
        >
          <ChevronRight
            aria-hidden="true"
            className={cn("size-3 transition-transform motion-reduce:transition-none", open && "rotate-90")}
          />
        </button>
        {fileCount > 0 ? (
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            title={branch.branch}
            className="min-w-0 flex-1 truncate text-left font-mono text-caption focus-visible:outline-2 focus-visible:outline-ring"
          >
            {branch.branch}
          </button>
        ) : (
          // Nothing to disclose, so the name is not a button: a control that
          // does nothing is worse than plain text.
          <span title={branch.branch} className="min-w-0 flex-1 truncate font-mono text-caption">
            {branch.branch}
          </span>
        )}
        {merging ? (
          <span className="flex h-5 shrink-0 items-center gap-1 text-micro text-muted-foreground">
            <Spinner className="size-3" aria-hidden="true" />
            {t(($) => $.resources.branches_merging)}
          </span>
        ) : (
          <>
            <span
              className={cn(
                "flex h-5 shrink-0 items-center whitespace-nowrap text-micro",
                branch.state === "pending" ? "text-warning" : "text-muted-foreground",
              )}
            >
              {branch.state === "merged" ? (mergedPicker ? null : mergedLabel) : branch.state === "pending"
                ? t(($) => $.resources.branches_state_pending)
                : branch.state === "unknown"
                  ? t(($) => $.resources.branches_state_unknown)
                  : branch.state === "unavailable"
                    ? t(($) => $.resources.branches_state_elsewhere)
                    : branch.state === "missing"
                      ? t(($) => $.resources.branches_state_missing)
                      : null}
            </span>
            <div className="flex h-5 shrink-0 items-center gap-0.5">
              <IconButton
                label={t(($) => $.resources.branches_copy_merge, { branch: branch.branch })}
                size="icon-xs"
                className="text-muted-foreground"
                onClick={() => void copyMerge()}
              >
                <Copy />
              </IconButton>
              {mergeable && onComplete && (
                <Button size="xs" variant="secondary" disabled={mergeDisabled} title={mergeHint} onClick={() => void merge(true)}>{t(($) => $.resources.branches_merge_complete, { target: branch.target })}</Button>
              )}
              {mergeable && (
                <Button size="xs" variant="secondary" disabled={mergeDisabled} title={mergeHint} onClick={() => void merge()}>
                  {t(($) => $.resources.branches_merge_into, { target: branch.target })}
                </Button>
              )}
              <BranchTargetMenu branch={delivered} scopeKey={path} label={mergedPicker ? mergedLabel : undefined} selected={choice.selected || branch.target || branch.merged_into || ""} onSelect={choice.select} disabled={merging} />
            </div>
          </>
        )}
      </div>

      {choice.failed && <p role="alert" className="text-caption text-destructive">{t(($) => $.resources.branches_stale)}</p>}
      {branch.state !== "merged" && choice.mergedTargets.length > 0 && <p className="text-caption text-muted-foreground">{t(($) => $.resources.branch_merged_into, { branch: choice.mergedTargets.join(", ") })}</p>}
      {mergeable && mergeHint && <p className="pl-[22px] text-caption text-muted-foreground">{mergeHint}</p>}
      {fileCount > 0 && (
        <div className="pl-[22px] text-micro text-muted-foreground">
          {t(($) => $.resources.branches_files_summary, {
            count: fileCount,
            added: additions,
            removed: deletions,
          })}
        </div>
      )}

      {upstream && branch.state !== "merged" && (
        <div className="pl-[22px] text-micro">
          {upstream.html_url ? (
            <a
              href={upstream.html_url}
              target="_blank"
              rel="noreferrer noopener"
              title={upstream.title}
              className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            >
              {t(($) => $.resources.branches_upstream_merged, { number: upstream.number })}
            </a>
          ) : (
            // A mirrored PR without a URL still says the work landed upstream; a
            // link to nowhere would look broken instead.
            <span className="text-muted-foreground">
              {t(($) => $.resources.branches_upstream_merged, { number: upstream.number })}
            </span>
          )}
        </div>
      )}

      {open && files.length > 0 && (
        <ul className="mt-1 flex max-h-44 flex-col gap-0.5 overflow-y-auto pl-[22px]">
          {files.map((file) => {
            const status = FILE_STATUS[file.status] ?? FILE_STATUS.other!;
            return (
              <li key={file.path} className="flex min-w-0 items-center gap-1.5 text-micro">
                <span
                  aria-hidden="true"
                  className={cn("w-2.5 shrink-0 font-mono font-medium", status.tone)}
                >
                  {status.letter}
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground" title={file.path}>
                  {file.path}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {branch.hygiene && (
        <div className="pl-[22px]">
          <BranchHygieneNotice
            hygiene={branch.hygiene}
            mode={branch.state === "merged" ? "merged" : "preview"}
          />
        </div>
      )}

      {failure && (
        <div className="flex flex-col gap-1 pl-[22px]">
          <BranchMergeFailure
            result={failure}
            projectId={projectId}
            agentId={delivered.agent_id}
            agentName={agentName}
            askingAgent={askingAgent}
            onAskAgent={branch.target ? onAskAgent : undefined}
            allowCreateTask={allowCreateTask}
          />
        </div>
      )}
    </div>
  );
}

export function formatHygienePaths(items: { path: string; is_dir?: boolean }[]): string {
  return items.map((item) => (item.is_dir ? `${item.path}/` : item.path)).join(", ");
}

/**
 * Persistent hygiene summary shown on branch rows and merge cards:
 * - auto-added .gitignore entries and auto-excluded temporary paths
 * - uncertain paths kept uncommitted for the user to review
 */
export function BranchHygieneNotice({
  hygiene,
  mode,
}: {
  hygiene: LocalBranchHygieneReport;
  mode: "preview" | "merged";
}) {
  const { t } = useT("projects");
  const gitignoreAdded = hygiene.gitignore_added ?? [];
  const autoCleaned = hygiene.auto_cleaned ?? [];
  const uncertain = hygiene.uncertain ?? [];
  if (gitignoreAdded.length === 0 && autoCleaned.length === 0 && uncertain.length === 0) {
    return null;
  }

  const workingUncertain = uncertain.filter((item) => item.disposition !== "saved_ref");
  const savedUncertain = uncertain.filter((item) => item.disposition === "saved_ref");

  return (
    <div className="mt-1 flex flex-col gap-1 rounded-md border bg-muted/50 px-2.5 py-2 text-micro">
      {gitignoreAdded.length > 0 && (
        <p className="break-words text-muted-foreground">
          {mode === "merged"
            ? t(($) => $.resources.branches_hygiene_merged_ignore, { paths: gitignoreAdded.join(", ") })
            : t(($) => $.resources.branches_hygiene_preview_ignore, { paths: gitignoreAdded.join(", ") })}
        </p>
      )}
      {autoCleaned.length > 0 && (
        <p className="break-words text-muted-foreground">
          {mode === "merged"
            ? t(($) => $.resources.branches_hygiene_merged_clean, { paths: formatHygienePaths(autoCleaned) })
            : t(($) => $.resources.branches_hygiene_preview_clean, { paths: formatHygienePaths(autoCleaned) })}
        </p>
      )}
      {mode === "preview" && uncertain.length > 0 && (
        <p className="break-words text-warning">
          {t(($) => $.resources.branches_hygiene_preview_uncertain, { paths: formatHygienePaths(uncertain) })}
        </p>
      )}
      {mode === "merged" && workingUncertain.length > 0 && (
        <p className="break-words text-warning">
          {t(($) => $.resources.branches_hygiene_merged_uncertain_working, {
            paths: formatHygienePaths(workingUncertain),
          })}
        </p>
      )}
      {mode === "merged" && savedUncertain.length > 0 && (
        <p className="break-words text-warning">
          {t(($) => $.resources.branches_hygiene_merged_uncertain_saved, {
            ref: hygiene.backup_ref ?? "git ref",
            paths: formatHygienePaths(savedUncertain),
          })}
        </p>
      )}
    </div>
  );
}

/**
 * Why a merge did not happen, in words the member can act on, with git's own
 * lines under it when they add something the sentence cannot.
 */
export function BranchMergeFailure({
  result,
  projectId,
  agentId,
  agentName,
  askingAgent = false,
  onAskAgent,
  allowCreateTask = true,
}: {
  result: FailedMerge;
  projectId?: string | null;
  agentId?: string | null;
  agentName?: string;
  askingAgent?: boolean;
  onAskAgent?: (target: string, diagnostics: string) => void;
  allowCreateTask?: boolean;
}) {
  const { t } = useT("projects");
  const text = (() => {
    switch (result.reason) {
      case "stale_review":
        return t(($) => $.resources.branches_stale);
      case "detached_head":
        return t(($) => $.resources.branches_merge_failed_detached);
      case "working_tree_conflict":
        return t(($) => $.resources.upstream_conflict);
      case "conflict":
        return t(($) => $.resources.branches_merge_failed_conflict);
      case "untracked_conflict": {
        // `paths` is the complete list; `message` is the capped one, kept for a
        // result that predates it.
        const named = ("paths" in result ? (result.paths ?? []) : []).slice(0, UNTRACKED_NAMED_MAX);
        return t(($) => $.resources.branches_merge_failed_untracked, {
          files: named.length > 0 ? named.join(", ") : (result.message ?? ""),
        });
      }
      case "branch_missing":
        return t(($) => $.resources.branches_merge_failed_missing);
      case "busy":
        return t(($) => $.resources.branches_merge_failed_busy);
      case "rollback_failed":
        return t(($) => $.resources.branches_merge_failed_rollback);
      case "path_unavailable":
        return t(($) => $.resources.branches_merge_failed_path);
      default:
        return result.message || t(($) => $.resources.branches_merge_failed_unknown);
    }
  })();
  const untrackedPaths = "paths" in result ? (result.paths ?? []) : [];
  const hiddenUntracked =
    result.reason === "untracked_conflict"
      ? Math.max(0, untrackedPaths.length - UNTRACKED_NAMED_MAX)
      : 0;
  // Only these two carry detail the sentence cannot: which files conflicted, or
  // where the folder ended up. The others already name what stands in the way.
  const detail =
    (result.reason === "conflict" || result.reason === "rollback_failed") && result.message
      ? result.message
      : null;
  return (
    <div className="flex flex-col gap-0.5">
      <p role="alert" className="text-micro text-destructive">
        {text}
      </p>
      {hiddenUntracked > 0 && (
        <p className="text-micro text-muted-foreground">
          {t(($) => $.resources.branches_merge_failed_untracked_more, { count: hiddenUntracked })}
        </p>
      )}
      {detail && detail !== text && (
        <pre className="max-h-24 overflow-y-auto whitespace-pre-wrap break-words font-mono text-micro text-muted-foreground">
          {detail}
        </pre>
      )}
      {onAskAgent && agentName ? (
        <Button
          size="sm"
          variant="secondary"
          className="mt-1 self-start"
          onClick={() => onAskAgent(result.target, mergeDiagnostics(result))}
          disabled={askingAgent}
          aria-busy={askingAgent || undefined}
        >
          {askingAgent ? (
            <Spinner className="size-3" aria-hidden="true" />
          ) : (
            <Bot aria-hidden="true" />
          )}
          {t(($) => $.resources.branches_ask_agent, { name: agentName })}
        </Button>
      ) : allowCreateTask && (result.reason === "conflict" || result.reason === "untracked_conflict" || result.reason === "working_tree_conflict") ? (
        <Button size="sm" variant="secondary" className="mt-1 self-start" onClick={() => {
          const diagnostics = mergeDiagnostics(result);
          const fence = "~".repeat(Math.max(3, ...(diagnostics.match(/~+/g) ?? []).map((run) => run.length + 1)));
          useModalStore.getState().open("create-issue", {
            isolated_draft: true,
            project_id: projectId ?? null,
            assignee_type: agentId ? "agent" : null,
            assignee_id: agentId ?? null,
            initial_title: t(($) => $.resources.branch_conflict_title, { branch: result.source, target: result.target }),
            initial_description: [t(($) => $.resources.branch_resolve_prompt, { branch: result.source, target: result.target }), "", fence + "text", diagnostics, fence].join("\n"),
          });
        }}>
          <Bot aria-hidden="true" />{t(($) => $.resources.branch_conflict_task)}
        </Button>
      ) : null}
    </div>
  );
}
