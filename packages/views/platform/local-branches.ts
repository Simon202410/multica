// Desktop-only helpers for the branches a local folder received.
//
// The repository is on this machine, so the answer comes from the bundled
// `multica` CLI through the main process — never from the server. On web there is
// no filesystem and no git, so these degrade to "not supported" and the caller
// hides the affordance instead of showing an empty state that looks like work.

export type LocalBranchState = "pending" | "merged" | "missing" | "unknown";

/** One file the branch touches, as git names it. */
export interface LocalBranchFile {
  path: string;
  /** "added" | "modified" | "deleted" | "renamed" | "other". */
  status: string;
}

export interface LocalPushTarget {
  branch: string;
  commit: string;
  remote?: string;
  destination?: string;
  pushed: boolean;
}

export interface LocalBranchHygieneCleaned {
  path: string;
  is_dir?: boolean;
  file_count?: number;
  reason: string;
  source: "tree" | "history" | "both" | string;
}

export interface LocalBranchHygieneUncertain {
  path: string;
  is_dir?: boolean;
  file_count?: number;
  reason: string;
  disposition: "working_tree" | "saved_ref" | "preview" | string;
}

export interface LocalBranchHygieneReport {
  auto_cleaned?: LocalBranchHygieneCleaned[];
  gitignore_added?: string[];
  uncertain?: LocalBranchHygieneUncertain[];
  backup_ref?: string;
}

export interface LocalBranch {
  push_targets?: LocalPushTarget[];
  pushed?: boolean;
  agent_id?: string;
  branch: string;
  state: LocalBranchState;
  target?: string;
  targets?: string[];
  target_commit?: string;
  merged_targets?: string[];
  task_id?: string;
  workspace_id?: string;
  conversation_id?: string;
  merged_into?: string;
  commit?: string;
  delivered_at?: string;
  /** What merging would bring in, against the branch it would land in. */
  files?: LocalBranchFile[];
  files_total?: number;
  additions?: number;
  deletions?: number;
  /** Pre-merge hygiene preview (pending) or persisted post-merge feedback (merged). */
  hygiene?: LocalBranchHygieneReport;
}

export type LocalBranchesResult =
  | { ok: true; branches: LocalBranch[]; autoMerge?: boolean }
  | { ok: false; branches: []; reason: "unsupported" | "failed"; error?: string };

/** Same vocabulary the CLI reports; the UI translates each one. */
export type LocalBranchMergeReason =
  | "merged"
  | "already_merged"
  /** The branch is in, but the member's uncommitted edits were left conflicted. */
  | "merged_stash_conflict"
  /** The branch is in after clearing untracked copies identical to its own. */
  | "merged_cleaned_untracked"
  | "detached_head"
  | "conflict"
  /** Untracked files in the folder would be overwritten; nothing was touched. */
  | "untracked_conflict"
  | "branch_missing"
  | "busy"
  | "rollback_failed"
  | "git_error"
  | "path_unavailable"
  | "invalid_request"
  | "hygiene_blocked";

export type LocalBranchMergeResult =
  /** `message` names the files whose uncommitted edits the merge could not reapply. */
  | { ok: true; reason: string; commit?: string; message?: string; hygiene?: LocalBranchHygieneReport }
  | {
      ok: false;
      reason: LocalBranchMergeReason | string;
      message?: string;
      /** Every untracked file in the way; `message` names only the first few. */
      paths?: string[];
      hygiene?: LocalBranchHygieneReport;
      error?: string;
    };

export interface Upstream {
  branch: string;
  upstream: string;
  localCommit: string;
  commit: string;
  behind: number;
  conflicts?: string[];
}

interface DesktopLocalBranchesAPI {
  inspectUpstream?: (path: string) => Promise<{ ok: boolean; upstream?: Upstream | null }>;
  pullUpstream?: (path: string, branch: string, upstream: string, localCommit: string, commit: string) => Promise<LocalBranchMergeResult>;
  listLocalBranches?: (path: string, branch?: string, target?: string) => Promise<{ ok: boolean; auto_merge?: boolean; targets?: string[]; branches: LocalBranch[]; error?: string }>;
  setLocalBranchAutoMerge?: (path: string, enabled: boolean) => Promise<{ ok: boolean; auto_merge?: boolean; error?: string }>;
  pushLocalBranch?: (path: string, branch: string, commit: string, target: LocalPushTarget) => Promise<{ ok: boolean; reason?: string; message?: string; hygiene?: LocalBranchHygieneReport }>;
  mergeLocalBranch?: (
    path: string,
    branch: string,
    target: string,
    commit: string,
    targetCommit?: string,
    title?: string,
  ) => Promise<{
    ok: boolean;
    reason?: string;
    message?: string;
    paths?: string[];
    commit?: string;
    hygiene?: LocalBranchHygieneReport;
    error?: string;
  }>;
}

function api(): DesktopLocalBranchesAPI | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { desktopAPI?: DesktopLocalBranchesAPI }).desktopAPI;
}

/**
 * Whether this shell can inspect folders at all. Callers use it to decide
 * between rendering the merge affordance and rendering nothing.
 */
export function canInspectLocalBranches(): boolean {
  return typeof api()?.listLocalBranches === "function";
}

export async function listLocalBranches(path: string, branch?: string, target?: string): Promise<LocalBranchesResult> {
  const call = api()?.listLocalBranches;
  if (!call) return { ok: false, branches: [], reason: "unsupported" };
  try {
    const result = await call(path, branch, target);
    if (!result.ok) {
      return { ok: false, branches: [], reason: "failed", error: result.error };
    }
    return {
      ok: true,
      autoMerge: result.auto_merge,
      branches: (result.branches ?? []).map((row) => ({ ...row, targets: result.targets })),
    };
  } catch (err) {
    return {
      ok: false,
      branches: [],
      reason: "failed",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function setLocalBranchAutoMerge(
  path: string,
  enabled: boolean,
): Promise<{ ok: boolean; autoMerge?: boolean; error?: string }> {
  const call = api()?.setLocalBranchAutoMerge;
  if (!call) return { ok: false, error: "unsupported" };
  try {
    const result = await call(path, enabled);
    return { ok: result.ok, autoMerge: result.auto_merge, error: result.error };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function inspectUpstream(path: string) {
  const call = api()?.inspectUpstream;
  if (!call) return null;
  const result = await call(path);
  if (!result.ok) throw new Error("Upstream check failed");
  return result.upstream ?? null;
}

export async function pullUpstream(path: string, review: Upstream): Promise<LocalBranchMergeResult> {
  const call = api()?.pullUpstream;
  if (!call) return { ok: false, reason: "unsupported" };
  return call(path, review.branch, review.upstream, review.localCommit, review.commit);
}

export async function pushLocalBranch(
  path: string,
  branch: string,
  commit: string,
  target: LocalPushTarget,
): Promise<{ ok: boolean; reason?: string; message?: string; hygiene?: LocalBranchHygieneReport }> {
  const call = api()?.pushLocalBranch;
  if (!call) return { ok: false, reason: "unsupported" };
  try {
    return await call(path, branch, commit, target);
  } catch {
    return { ok: false, reason: "push_failed" };
  }
}

export async function mergeLocalBranch(
  path: string,
  branch: string,
  target: string,
  commit: string,
  targetCommit?: string,
  title?: string,
): Promise<LocalBranchMergeResult> {
  const call = api()?.mergeLocalBranch;
  if (!call) return { ok: false, reason: "invalid_request", error: "unsupported" };
  try {
    const result = title
      ? await call(path, branch, target, commit, targetCommit, title)
      : targetCommit !== undefined
        ? await call(path, branch, target, commit, targetCommit)
        : await call(path, branch, target, commit);
    if (result.ok) {
      return { ok: true, reason: result.reason ?? "merged", commit: result.commit, message: result.message, hygiene: result.hygiene };
    }
    return {
      ok: false,
      reason: result.reason ?? "git_error",
      message: result.message,
      paths: result.paths,
      hygiene: result.hygiene,
      error: result.error,
    };
  } catch (err) {
    return {
      ok: false,
      reason: "git_error",
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
