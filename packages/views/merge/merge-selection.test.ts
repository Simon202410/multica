// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Project } from "@multica/core/types";
import { mergeProjectChoices, resolveMergeProjectId } from "./merge-selection";

const project = (id: string, archived = false) =>
  ({ id, title: `Project ${id}`, archived_at: archived ? "2026-01-01T00:00:00Z" : null }) as Project;

describe("mergeProjectChoices", () => {
  it("keeps the list order and drops archived projects", () => {
    const choices = mergeProjectChoices([project("a"), project("b", true), project("c")]);
    expect(choices.map((choice) => choice.id)).toEqual(["a", "c"]);
  });

  it("has nothing to offer without projects", () => {
    expect(mergeProjectChoices([])).toEqual([]);
  });
});

describe("resolveMergeProjectId", () => {
  const choices = [project("a"), project("b")];

  it("selects the first project when the URL names none", () => {
    expect(resolveMergeProjectId(choices, null)).toBe("a");
    expect(resolveMergeProjectId(choices, "")).toBe("a");
  });

  it("keeps the project the URL names", () => {
    expect(resolveMergeProjectId(choices, "b")).toBe("b");
  });

  // A stale link — the project was archived, deleted, or belongs to another
  // workspace — must not leave the branch view pointing at nothing while a
  // project is available.
  it("falls back to the first project for an unknown id", () => {
    expect(resolveMergeProjectId(choices, "gone")).toBe("a");
  });
});
