import { describe, expect, it } from "vitest";
import { formatIssueListTitle, issueListTitleText } from "./issue-list-title";

describe("formatIssueListTitle", () => {
  it("prefixes a title with the human-readable identifier", () => {
    expect(formatIssueListTitle("MUL-123", "Fix the login flow")).toBe("MUL-123 Fix the login flow");
  });

  it.each(["MUL-123", "MUL-123: Fix the login flow", "mul-123 - Fix the login flow", "MUL-123 中文标题"])(
    "does not duplicate an identifier already at the start of %s",
    (title) => {
      expect(formatIssueListTitle("MUL-123", title)).toBe(title);
    },
  );

  it("does not treat a longer identifier-like word as an existing prefix", () => {
    expect(formatIssueListTitle("MUL-123", "MUL-1234 follow-up")).toBe("MUL-123 MUL-1234 follow-up");
  });

  it("returns the title portion for a separate identifier badge", () => {
    expect(issueListTitleText("MUL-123", "Fix the login flow")).toBe("Fix the login flow");
    expect(issueListTitleText("MUL-123", "MUL-123: Fix the login flow")).toBe("Fix the login flow");
    expect(issueListTitleText("MUL-123", "MUL-1234 follow-up")).toBe("MUL-1234 follow-up");
  });

  it("falls back to whichever value is available", () => {
    expect(formatIssueListTitle("MUL-123", "   ")).toBe("MUL-123");
    expect(formatIssueListTitle(undefined, "  Fix it  ")).toBe("Fix it");
    expect(formatIssueListTitle(undefined, undefined)).toBe("");
  });
});
