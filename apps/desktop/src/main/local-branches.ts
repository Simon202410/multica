import { ipcMain } from "electron";
import { execFile } from "child_process";
import { isAbsolute } from "path";
import { resolveCliBinary } from "./daemon-manager";

// The branches a folder received, and merging one of them, are facts about this
// machine: the repository is the only source of truth, and the server never sees
// it. The renderer therefore asks the main process, which runs the bundled
// `multica` CLI — the same command a member can run in a terminal — instead of
// growing a second, divergent copy of the git logic in TypeScript.
//
// Nothing here holds state: every call is one short-lived process.

const LIST_TIMEOUT_MS = 30_000;
// A merge waits for the folder lock (up to 5s), runs git, and reports. Five
// minutes covers a large repository without leaving the click hanging forever.
const MERGE_TIMEOUT_MS = 5 * 60_000;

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
  agent_id?: string;
  branch: string;
  state: "pending" | "merged" | "missing" | "unknown";
  merged_into?: string;
  commit?: string;
  delivered_at?: string;
  files?: { path: string; status: string }[];
  files_total?: number;
  additions?: number;
  deletions?: number;
  hygiene?: LocalBranchHygieneReport;
}

export interface LocalBranchListResult {
  ok: boolean;
  auto_merge?: boolean;
  branches: LocalBranch[];
  error?: string;
}

export interface LocalBranchAutoMergeResult {
  ok: boolean;
  auto_merge?: boolean;
  error?: string;
}

export interface LocalBranchMergeResult {
  ok: boolean;
  reason?: string;
  message?: string;
  /** Every untracked file in the way; `message` names only the first few. */
  paths?: string[];
  commit?: string;
  hygiene?: LocalBranchHygieneReport;
  error?: string;
}

export function setupLocalBranches(): void {
  ipcMain.handle("local-branches:upstream", (_event, path: unknown) => {
    if (!isFolderArgument(path)) return { ok: false };
    return runBranchCli(["upstream", "--path", path], 65_000, { ok: false });
  });
  ipcMain.handle("local-branches:pull", (_event, path: unknown, branch: unknown, upstream: unknown, local: unknown, commit: unknown) => {
    if (!isFolderArgument(path) || !isBranchArgument(branch) || !isBranchArgument(upstream) || !isCommit(local) || !isCommit(commit)) {
      return { ok: false, reason: "invalid_request" };
    }
    return runBranchCli<LocalBranchMergeResult>(["pull", "--path", path, "--branch", branch, "--upstream", upstream, "--local-commit", local, "--commit", commit], MERGE_TIMEOUT_MS, { ok: false });
  });
  ipcMain.handle("local-branches:list", (_event, path: unknown, branch?: unknown, target?: unknown) => {
    if (!isFolderArgument(path)) return { ok: false, branches: [], error: "invalid folder" };
    const args = ["list", "--path", path, "--output", "json"];
    if (branch !== undefined || target !== undefined) {
      if (!isBranchArgument(branch) || !isBranchArgument(target)) return { ok: false, branches: [], error: "invalid branch" };
      args.push("--branch", branch, "--target", target);
    }
    return runBranchCli<LocalBranchListResult>(args, LIST_TIMEOUT_MS, {
      ok: false,
      branches: [],
    });
  });

  ipcMain.handle("local-branches:set-auto-merge", (_event, path: unknown, enabled: unknown) => {
    if (!isFolderArgument(path) || typeof enabled !== "boolean") {
      return { ok: false, error: "invalid request" };
    }
    return runBranchCli<LocalBranchAutoMergeResult>(
      ["auto-merge", "--path", path, `--enabled=${enabled ? "true" : "false"}`],
      LIST_TIMEOUT_MS,
      { ok: false },
    );
  });

  ipcMain.handle("local-branches:push", (_event, path: unknown, branch: unknown, commit: unknown, target: unknown) => {
    if (!isFolderArgument(path) || !isBranchArgument(branch) || !isCommit(commit) || !target || typeof target !== "object" ||
        !("branch" in target && isBranchArgument(target.branch)) || !("commit" in target && isCommit(target.commit)) ||
        !("remote" in target && isBranchArgument(target.remote)) || !("destination" in target && isBranchArgument(target.destination))) {
      return { ok: false, reason: "invalid_request" };
    }
    return runBranchCli<LocalBranchMergeResult>([
      "push", "--path", path, "--branch", branch, "--commit", commit,
      "--target", target.branch, "--target-commit", target.commit, "--remote", target.remote, "--destination", target.destination,
    ], MERGE_TIMEOUT_MS, { ok: false });
  });

  ipcMain.handle("local-branches:merge", (_event, path: unknown, branch: unknown, target: unknown, commit: unknown, targetCommit?: unknown, title?: unknown) => {
    if (!isFolderArgument(path) || !isBranchArgument(branch) || !isBranchArgument(target) || typeof commit !== "string" || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) {
      return { ok: false, reason: "invalid_request", error: "invalid folder or branch" };
    }
    const args = ["merge", "--path", path, "--branch", branch, "--target", target, "--commit", commit, "--output", "json"];
    if (targetCommit !== undefined) {
      if (typeof targetCommit !== "string" || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(targetCommit)) return { ok: false, reason: "invalid_request" };
      args.push("--target-commit", targetCommit);
    }
    if (typeof title === "string") {
      const cleaned = title.replace(/[\r\n\0]+/g, " ").trim().slice(0, 200);
      if (cleaned.length > 0) {
        args.push("--title", cleaned);
      }
    }
    return runBranchCli<LocalBranchMergeResult>(
      args,
      MERGE_TIMEOUT_MS,
      { ok: false },
    );
  });
}

/**
 * The CLI has to be told which folder to look at, so anything that is not an
 * absolute path is refused before a process starts. The branch is a ref name;
 * one that starts with a dash would be read as a flag.
 */
function isCommit(value: unknown): value is string {
  return typeof value === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
}

function isFolderArgument(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && isAbsolute(value) && !value.startsWith("-");
}

function isBranchArgument(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.length === 0 || value.length > 512 || value.startsWith("-")) return false;
  return !/[\s\0]/.test(value);
}

async function runBranchCli<T>(args: string[], timeout: number, fallback: T): Promise<T> {
  const bin = await resolveCliBinary();
  if (!bin) {
    return { ...fallback, error: "the multica CLI is not available" } as T;
  }

  return new Promise<T>((resolve) => {
    execFile(bin, ["branch", ...args], { timeout, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      // A failed merge still prints its full answer on stdout and exits
      // non-zero, so parse first and only fall back to the error.
      const parsed = parseJson<T>(stdout);
      if (parsed) {
        resolve(parsed);
        return;
      }
      const message = err instanceof Error ? err.message : String(err ?? "no output");
      resolve({ ...fallback, error: message } as T);
    });
  });
}

function parseJson<T>(stdout: string): T | null {
  const text = stdout.trim();
  if (!text.startsWith("{")) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}
