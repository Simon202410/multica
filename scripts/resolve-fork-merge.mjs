#!/usr/bin/env node
/**
 * Resolve the fork-vs-upstream merge conflicts that otherwise repeat on every
 * pull.
 *
 * This fork deletes files that upstream keeps, so every merge that touches one
 * of those files reports `modify/delete` and the deletion has to be
 * re-confirmed by hand. The decisions live in `scripts/fork-merge-rules.json`,
 * so nothing is guessed:
 *
 * - A rule fires only when the local side deleted the file and upstream
 *   changed it in this merge (a modify/delete conflict: merge-base and their
 *   side present, no local side; the file in the two-dot diff).
 * - A rule with `"upstreamChange": "comments-only"` fires only when every line
 *   upstream changed is a comment or blank line. A real edit in that file stops
 *   the rule and leaves it for review.
 *
 * Usage, during a merge, before committing:
 *
 *   git merge upstream/main            # conflicts are expected
 *   node scripts/resolve-fork-merge.mjs [--dry-run]
 *   git commit
 */
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const RULES_PATH = path.join(REPO_ROOT, "scripts/fork-merge-rules.json");

const SUPPORTED_ACTIONS = ["keep-deleted"];
const SUPPORTED_UPSTREAM_CHANGES = ["comments-only", "any"];

function git(args, { allowFail = false } = {}) {
  try {
    return execFileSync("git", args, {
      cwd: REPO_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    if (allowFail) return null;
    throw error;
  }
}

/** Validate the rules file; throws with the offending rule id. */
export function parseRules(raw) {
  const rules = Array.isArray(raw?.rules) ? raw.rules : null;
  if (!rules) throw new Error('"rules" must be an array');
  return rules.map((rule, index) => {
    if (!rule || typeof rule.id !== "string" || !rule.id) {
      throw new Error(`rule ${index}: "id" must be a non-empty string`);
    }
    if (!SUPPORTED_ACTIONS.includes(rule.action)) {
      throw new Error(`rule ${rule.id}: action must be one of ${SUPPORTED_ACTIONS.join(", ")}`);
    }
    const upstreamChange = rule.upstreamChange ?? "comments-only";
    if (!SUPPORTED_UPSTREAM_CHANGES.includes(upstreamChange)) {
      throw new Error(`rule ${rule.id}: upstreamChange must be one of ${SUPPORTED_UPSTREAM_CHANGES.join(", ")}`);
    }
    if (!Array.isArray(rule.files) || rule.files.length === 0) {
      throw new Error(`rule ${rule.id}: "files" must list at least one path`);
    }
    for (const file of rule.files) {
      if (typeof file !== "string" || !file || path.isAbsolute(file)) {
        throw new Error(`rule ${rule.id}: file "${file}" must be a repo-relative path`);
      }
      if (file.split("/").includes("..")) {
        throw new Error(`rule ${rule.id}: file "${file}" must stay inside the repository`);
      }
    }
    return { ...rule, upstreamChange };
  });
}

function isCommentOrBlank(line) {
  const trimmed = line.trim();
  return trimmed === "" || trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*");
}

/**
 * True when `patch` (unified diff for one file) only adds or removes comment
 * and blank lines, so the two versions differ in comments alone.
 */
export function isCommentsOnlyPatch(patch) {
  let sawChange = false;
  for (const line of patch.split("\n")) {
    if (
      line.startsWith("+++") ||
      line.startsWith("---") ||
      line.startsWith("@@") ||
      line.startsWith("diff ") ||
      line.startsWith("index ") ||
      line.startsWith("new file") ||
      line.startsWith("deleted file") ||
      line.startsWith("similarity ") ||
      line.startsWith("rename ")
    ) {
      continue;
    }
    if (line.startsWith("+") || line.startsWith("-")) {
      sawChange = true;
      if (!isCommentOrBlank(line.slice(1))) return false;
    }
  }
  return sawChange;
}

/**
 * Split `git ls-files -u -z` output into path -> stage set.
 */
export function parseUnmerged(output) {
  const byPath = new Map();
  for (const record of output.split("\0")) {
    if (!record) continue;
    const tab = record.indexOf("\t");
    if (tab < 0) continue;
    const stage = Number(record.slice(0, tab).split(" ")[2]);
    const file = record.slice(tab + 1);
    const entry = byPath.get(file) ?? new Set();
    entry.add(stage);
    byPath.set(file, entry);
  }
  return byPath;
}

export function classifyConflicts({ rules, conflicts, touchedByTheirs, patchFor }) {
  const handled = [];
  const skipped = [];

  for (const rule of rules) {
    for (const file of rule.files) {
      const stages = conflicts.get(file);
      if (!stages) continue;

      // A modify/delete conflict records the merge base (stage 1) and their
      // side (stage 3), and no stage 2 at all: "ours" is the deletion. Any
      // other combination (text conflict, both deleted, ...) needs a human.
      if (!(stages.size === 2 && stages.has(1) && stages.has(3))) {
        skipped.push({ file, rule: rule.id, why: "conflict is not a local deletion of an upstream modification" });
        continue;
      }
      if (!touchedByTheirs.has(file)) {
        skipped.push({ file, rule: rule.id, why: "upstream did not change it in this merge" });
        continue;
      }
      if (rule.upstreamChange === "comments-only") {
        const patch = patchFor(file);
        if (patch === null) {
          skipped.push({ file, rule: rule.id, why: "could not read the upstream diff" });
          continue;
        }
        if (!isCommentsOnlyPatch(patch)) {
          skipped.push({ file, rule: rule.id, why: "upstream changed more than comments" });
          continue;
        }
      }
      handled.push({ file, rule: rule.id, reason: rule.reason ?? "" });
    }
  }

  const handledPaths = new Set(handled.map((item) => item.file));
  const remaining = [...conflicts.keys()].filter((file) => !handledPaths.has(file));
  return { handled, skipped, remaining };
}

function main() {
  const dryRun = process.argv.includes("--dry-run");

  const mergeHead = git(["rev-parse", "-q", "--verify", "MERGE_HEAD"], { allowFail: true });
  if (!mergeHead) {
    console.error("No merge in progress (MERGE_HEAD is missing). Run this after `git merge` reports conflicts.");
    process.exit(2);
  }
  const base = git(["merge-base", "HEAD", "MERGE_HEAD"]);
  const head = mergeHead.trim();
  const baseSha = base.trim();

  const rules = parseRules(JSON.parse(readFileSync(RULES_PATH, "utf8")));
  const conflicts = parseUnmerged(git(["ls-files", "-u", "-z"]));
  if (conflicts.size === 0) {
    console.log("No conflicts to resolve.");
    return;
  }

  const touchedByTheirs = new Set(
    git(["diff", "--name-only", "-z", baseSha, head]).split("\0").filter(Boolean),
  );
  const patchFor = (file) => git(["diff", baseSha, head, "--", file], { allowFail: true });
  const { handled, skipped, remaining } = classifyConflicts({ rules, conflicts, touchedByTheirs, patchFor });

  for (const item of skipped) {
    console.log(`left for review: ${item.file}  [${item.rule}] ${item.why}`);
  }

  if (handled.length === 0) {
    console.log(`\n${conflicts.size} conflicted path(s); no rule applied.`);
    return;
  }

  for (const item of handled) {
    console.log(`${dryRun ? "would keep deleted" : "keeping deleted"}: ${item.file}  [${item.rule}]${item.reason ? ` — ${item.reason}` : ""}`);
    if (!dryRun) {
      // The unmerged stages already carry the deletion; only the other side's
      // file is left in the working tree. Clear the index entry, then delete
      // the file: once it is untracked `git rm` only reports a non-match.
      git(["reset", "-q", "--", item.file]);
      git(["rm", "-q", "--cached", "--ignore-unmatch", "--", item.file]);
      rmSync(path.join(REPO_ROOT, item.file), { force: true });
    }
  }

  if (remaining.length > 0) {
    console.log(`\nStill conflicted — resolve by hand, then \`git add\`:\n  ${remaining.join("\n  ")}`);
  } else if (!dryRun) {
    console.log("\nAll conflicts resolved. Commit the merge to finish.");
  }
  if (dryRun) console.log("\nDry run: nothing changed.");
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main();
