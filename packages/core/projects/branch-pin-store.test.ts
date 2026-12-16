// @vitest-environment node

import { beforeEach, describe, expect, it } from "vitest";
import {
  branchPinScopeKey,
  isBranchPinned,
  isDefaultPinnedBranch,
  partitionTargetBranches,
  useBranchPinStore,
} from "./branch-pin-store";

describe("branch-pin-store", () => {
  beforeEach(() => {
    useBranchPinStore.setState({ byScope: {} });
  });

  it("pins main, master, release, and release/* branches by default", () => {
    expect(isDefaultPinnedBranch("main")).toBe(true);
    expect(isDefaultPinnedBranch("master")).toBe(true);
    expect(isDefaultPinnedBranch("release")).toBe(true);
    expect(isDefaultPinnedBranch("release/2.0")).toBe(true);
    expect(isDefaultPinnedBranch("release-2026")).toBe(true);
    expect(isDefaultPinnedBranch("develop")).toBe(true);
    expect(isDefaultPinnedBranch("agent/mika/g-8")).toBe(false);
    expect(isDefaultPinnedBranch("backup/main-pre-merge")).toBe(false);
  });

  it("partitions default-pinned branches ahead of regular branches in priority order", () => {
    const { pinned, others } = partitionTargetBranches([
      "agent/mika/g-8",
      "backup/main-pre-merge",
      "release/v1",
      "cindy/pensive",
      "main",
      "release",
    ]);

    expect(pinned).toEqual(["main", "release", "release/v1"]);
    expect(others).toEqual(["agent/mika/g-8", "backup/main-pre-merge", "cindy/pensive"]);
  });

  it("pins a custom branch to the top and lets users unpin default-pinned branches", () => {
    const scope = "/repo/flora";
    useBranchPinStore.getState().togglePin(scope, "agent/mika/g-8");

    const prefsAfterPin = useBranchPinStore.getState().byScope[branchPinScopeKey(scope)];
    expect(isBranchPinned("agent/mika/g-8", prefsAfterPin)).toBe(true);
    expect(
      partitionTargetBranches(["agent/mika/g-8", "cindy/pensive", "main", "release"], prefsAfterPin),
    ).toEqual({
      pinned: ["agent/mika/g-8", "main", "release"],
      others: ["cindy/pensive"],
    });

    // Unpinning a default-pinned branch moves it out of the pinned section.
    useBranchPinStore.getState().togglePin(scope, "release");
    const prefsAfterUnpin = useBranchPinStore.getState().byScope[branchPinScopeKey(scope)];
    expect(isBranchPinned("release", prefsAfterUnpin)).toBe(false);
    expect(
      partitionTargetBranches(["agent/mika/g-8", "cindy/pensive", "main", "release"], prefsAfterUnpin),
    ).toEqual({
      pinned: ["agent/mika/g-8", "main"],
      others: ["cindy/pensive", "release"],
    });

    // Re-pinning restores it to the pinned section.
    useBranchPinStore.getState().togglePin(scope, "release");
    const prefsAfterRepin = useBranchPinStore.getState().byScope[branchPinScopeKey(scope)];
    expect(isBranchPinned("release", prefsAfterRepin)).toBe(true);
  });
});
