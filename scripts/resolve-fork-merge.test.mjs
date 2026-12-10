import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { classifyConflicts, isCommentsOnlyPatch, parseRules } from "./resolve-fork-merge.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

const rules = parseRules({ rules: [{ id: "r1", action: "keep-deleted", files: ["a/b.tsx"] }] });

function diff({ added = [], removed = [], removedFile = false }) {
  return [
    "diff --git a/a/b.tsx b/a/b.tsx",
    removedFile ? "deleted file mode 100644" : "index 1111111..2222222 100644",
    "--- a/a/b.tsx",
    removedFile ? "+++ /dev/null" : "+++ b/a/b.tsx",
    "@@ -1,2 +1,2 @@",
    ...removed.map((line) => `-${line}`),
    ...added.map((line) => `+${line}`),
    " // untouched",
  ].join("\n");
}

function classify(overrides = {}) {
  return classifyConflicts({
    rules,
    conflicts: new Map([["a/b.tsx", new Set([1, 3])]]),
    touchedByTheirs: new Set(["a/b.tsx"]),
    patchFor: () => diff({ added: ["// note"] }),
    ...overrides,
  });
}

test("parseRules reads the repository rules file", () => {
  const raw = JSON.parse(readFileSync(path.join(HERE, "fork-merge-rules.json"), "utf8"));
  const parsed = parseRules(raw);
  assert.ok(parsed.length > 0);
  for (const rule of parsed) {
    assert.ok(rule.files.length > 0);
    assert.equal(rule.upstreamChange, "comments-only");
  }
});

test("parseRules rejects an unknown action", () => {
  assert.throws(
    () => parseRules({ rules: [{ id: "x", action: "delete-both", files: ["a"] }] }),
    /action/,
  );
});

test("parseRules rejects a file that escapes the repository", () => {
  assert.throws(
    () => parseRules({ rules: [{ id: "x", action: "keep-deleted", files: ["../etc/passwd"] }] }),
    /inside the repository/,
  );
});

test("parseRules rejects an absolute file", () => {
  assert.throws(
    () => parseRules({ rules: [{ id: "x", action: "keep-deleted", files: ["/tmp/a"] }] }),
    /repo-relative/,
  );
});

test("parseRules rejects a rule without files", () => {
  assert.throws(
    () => parseRules({ rules: [{ id: "x", action: "keep-deleted", files: [] }] }),
    /at least one path/,
  );
});

test("isCommentsOnlyPatch accepts a changed line comment", () => {
  assert.equal(isCommentsOnlyPatch(diff({ removed: ["// old wording"], added: ["// new wording"] })), true);
});

test("isCommentsOnlyPatch accepts a changed block comment line", () => {
  assert.equal(isCommentsOnlyPatch(diff({ added: [" * new wording"] })), true);
});

test("isCommentsOnlyPatch accepts an added blank line", () => {
  assert.equal(isCommentsOnlyPatch(diff({ added: [""] })), true);
});

test("isCommentsOnlyPatch rejects a changed code line", () => {
  assert.equal(
    isCommentsOnlyPatch(diff({ removed: ['const GLASS_RIM = "a";'], added: ['const GLASS_RIM = "b";'] })),
    false,
  );
});

test("isCommentsOnlyPatch rejects a comment plus a code change", () => {
  assert.equal(isCommentsOnlyPatch(diff({ added: ["// note", 'import x from "y";'] })), false);
});

test("isCommentsOnlyPatch rejects a whole-file deletion", () => {
  assert.equal(isCommentsOnlyPatch(diff({ removed: ["const a = 1;"], removedFile: true })), false);
});

test("isCommentsOnlyPatch rejects a diff with no changed lines", () => {
  assert.equal(isCommentsOnlyPatch(diff({})), false);
});

test("classifyConflicts keeps a locally deleted file when upstream only changed comments", () => {
  const { handled, skipped, remaining } = classify();
  assert.deepEqual(handled, [{ file: "a/b.tsx", rule: "r1", reason: "" }]);
  assert.deepEqual(skipped, []);
  assert.deepEqual(remaining, []);
});

test("classifyConflicts leaves it for review when upstream changed code", () => {
  const { handled, skipped, remaining } = classify({ patchFor: () => diff({ added: ["const a = 1;"] }) });
  assert.deepEqual(handled, []);
  assert.match(skipped[0].why, /more than comments/);
  assert.deepEqual(remaining, ["a/b.tsx"]);
});

test("classifyConflicts leaves it for review when the conflict is not a local deletion", () => {
  const { handled, remaining } = classify({ conflicts: new Map([["a/b.tsx", new Set([1, 2, 3])]]) });
  assert.deepEqual(handled, []);
  assert.deepEqual(remaining, ["a/b.tsx"]);
});

test("classifyConflicts leaves a stage-1-only conflict for review", () => {
  const { handled } = classify({ conflicts: new Map([["a/b.tsx", new Set([1])]]) });
  assert.deepEqual(handled, []);
});

test("classifyConflicts leaves a both-deleted conflict for review", () => {
  const { handled } = classify({ conflicts: new Map([["a/b.tsx", new Set([2])]]) });
  assert.deepEqual(handled, []);
});

test("classifyConflicts leaves it for review when upstream did not touch the file in this merge", () => {
  const { handled } = classify({ touchedByTheirs: new Set() });
  assert.deepEqual(handled, []);
});

test("classifyConflicts leaves it for review when the diff cannot be read", () => {
  const { handled, skipped } = classify({ patchFor: () => null });
  assert.deepEqual(handled, []);
  assert.match(skipped[0].why, /could not read/);
});

test("classifyConflicts ignores rules whose files are not conflicted", () => {
  const { handled, remaining } = classify({ conflicts: new Map([["other.tsx", new Set([1, 2, 3])]]) });
  assert.deepEqual(handled, []);
  assert.deepEqual(remaining, ["other.tsx"]);
});

test("classifyConflicts keeps unrelated conflicts out of the handled set", () => {
  const { handled, remaining } = classify({
    conflicts: new Map([
      ["a/b.tsx", new Set([1, 3])],
      ["c/d.tsx", new Set([1, 2, 3])],
    ]),
  });
  assert.deepEqual(handled.map((item) => item.file), ["a/b.tsx"]);
  assert.deepEqual(remaining, ["c/d.tsx"]);
});

test("classifyConflicts honours upstreamChange any", () => {
  const anyRules = parseRules({
    rules: [{ id: "r1", action: "keep-deleted", upstreamChange: "any", files: ["a/b.tsx"] }],
  });
  const { handled } = classify({
    rules: anyRules,
    patchFor: () => diff({ added: ["const a = 1;"] }),
  });
  assert.equal(handled.length, 1);
});
