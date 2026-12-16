import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "../platform/storage";

const MAX_REMEMBERED_SCOPES = 100;
const DEFAULT_SCOPE_KEY = "__default__";

export interface BranchPinPrefs {
  /** Branches the user explicitly pinned (newest first). */
  pinned: string[];
  /** Default-pinned branches (e.g. main, release) the user explicitly unpinned. */
  unpinned: string[];
}

export const EMPTY_BRANCH_PIN_PREFS: BranchPinPrefs = {
  pinned: [],
  unpinned: [],
};

/**
 * Priority rank for branches that are pinned to the top by default.
 * Returns -1 for ordinary branches.
 */
export function defaultBranchPinRank(name: string): number {
  const lower = name.trim().toLowerCase();
  if (lower === "main") return 0;
  if (lower === "master") return 1;
  if (lower === "release") return 2;
  if (lower.startsWith("release/") || lower.startsWith("release-")) return 3;
  if (lower === "develop" || lower === "dev") return 4;
  if (lower === "staging") return 5;
  if (lower === "production" || lower === "prod") return 6;
  return -1;
}

export function isDefaultPinnedBranch(name: string): boolean {
  return defaultBranchPinRank(name) >= 0;
}

export function isBranchPinned(name: string, prefs?: BranchPinPrefs): boolean {
  if (prefs?.pinned.includes(name)) return true;
  if (isDefaultPinnedBranch(name)) return !prefs?.unpinned.includes(name);
  return false;
}

/**
 * Splits target branches into pinned (top section) and unpinned (remaining)
 * lists. User-pinned branches come first in pinned order, followed by
 * default-pinned branches (main, master, release, ...) in priority order.
 */
export function partitionTargetBranches(
  targets: readonly string[],
  prefs?: BranchPinPrefs,
): { pinned: string[]; others: string[] } {
  const pinnedOrder = new Map<string, number>();
  (prefs?.pinned ?? []).forEach((branch, index) => {
    pinnedOrder.set(branch, index);
  });

  const pinned: string[] = [];
  const others: string[] = [];

  for (const target of targets) {
    if (isBranchPinned(target, prefs)) {
      pinned.push(target);
    } else {
      others.push(target);
    }
  }

  pinned.sort((a, b) => {
    const aUser = pinnedOrder.get(a);
    const bUser = pinnedOrder.get(b);
    if (aUser !== undefined && bUser !== undefined) return aUser - bUser;
    if (aUser !== undefined) return -1;
    if (bUser !== undefined) return 1;

    const aRank = defaultBranchPinRank(a);
    const bRank = defaultBranchPinRank(b);
    if (aRank !== bRank) return aRank - bRank;
    return a.localeCompare(b);
  });

  return { pinned, others };
}

function normalizeScopeKey(scopeKey?: string): string {
  const trimmed = scopeKey?.trim();
  return trimmed ? trimmed : DEFAULT_SCOPE_KEY;
}

function sanitizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && item.trim() && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

interface BranchPinState {
  byScope: Record<string, BranchPinPrefs>;
  togglePin: (scopeKey: string | undefined, branch: string) => void;
}

export const useBranchPinStore = create<BranchPinState>()(
  persist(
    (set) => ({
      byScope: {},
      togglePin: (scopeKey, branch) =>
        set((state) => {
          const key = normalizeScopeKey(scopeKey);
          const current = state.byScope[key] ?? EMPTY_BRANCH_PIN_PREFS;
          const currentlyPinned = isBranchPinned(branch, current);
          let nextPinned: string[];
          let nextUnpinned: string[];
          if (currentlyPinned) {
            nextPinned = current.pinned.filter((item) => item !== branch);
            nextUnpinned = isDefaultPinnedBranch(branch)
              ? [...current.unpinned.filter((item) => item !== branch), branch]
              : current.unpinned;
          } else {
            nextPinned = [branch, ...current.pinned.filter((item) => item !== branch)];
            nextUnpinned = current.unpinned.filter((item) => item !== branch);
          }

          const { [key]: _previous, ...rest } = state.byScope;
          const nextScope: BranchPinPrefs = { pinned: nextPinned, unpinned: nextUnpinned };
          if (nextScope.pinned.length === 0 && nextScope.unpinned.length === 0) {
            return { byScope: rest };
          }
          const entries = Object.entries({ ...rest, [key]: nextScope });
          return { byScope: Object.fromEntries(entries.slice(-MAX_REMEMBERED_SCOPES)) };
        }),
    }),
    {
      name: "multica_branch_pins",
      storage: createJSONStorage(() => defaultStorage),
      partialize: ({ byScope }) => ({ byScope }),
      merge: (persisted, current) => {
        const saved =
          persisted && typeof persisted === "object" && "byScope" in persisted
            ? persisted.byScope
            : null;
        const byScope: Record<string, BranchPinPrefs> = {};
        if (saved && typeof saved === "object") {
          for (const [scope, raw] of Object.entries(saved)) {
            if (!raw || typeof raw !== "object") continue;
            const entry = raw as { pinned?: unknown; unpinned?: unknown };
            const pinned = sanitizeStringList(entry.pinned);
            const unpinned = sanitizeStringList(entry.unpinned);
            if (pinned.length > 0 || unpinned.length > 0) {
              byScope[scope] = { pinned, unpinned };
            }
          }
        }
        return { ...current, byScope };
      },
    },
  ),
);

export function branchPinScopeKey(scopeKey?: string): string {
  return normalizeScopeKey(scopeKey);
}
