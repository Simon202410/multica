// @vitest-environment jsdom

import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithI18n } from "../../test/i18n";
import en from "../../locales/en/issues.json";
import projectStrings from "../../locales/en/projects.json";

const state = vi.hoisted(() => ({
  tasks: [] as unknown[],
  branches: { ok: true, branches: [] as unknown[] } as unknown,
  mergedBranches: {} as Record<string, unknown>,
  inspectable: true,
  mergeBranch: vi.fn(),
  copyText: vi.fn(),
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: { queryKey?: unknown[]; select?: (data: unknown) => unknown }) => {
    const key = options?.queryKey?.[0];
    const data =
      key === "issue-tasks"
        ? state.tasks
        : key === "local-branches"
          ? state.branches
          : key === "github"
            ? state.mergedBranches
            : undefined;
    // Apply `select` like the real hook, or a row would receive the raw answer
    // its caller expects to have shaped.
    return { data: options?.select ? options.select(data) : data };
  },
  queryOptions: (options: unknown) => options,
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock("@multica/core/issues/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@multica/core/issues/queries")>()),
  issueTasksOptions: () => ({ queryKey: ["issue-tasks"], queryFn: vi.fn() }),
}));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "workspace-1" }));
vi.mock("../../platform/local-branches", () => ({
  canInspectLocalBranches: () => state.inspectable,
  listLocalBranches: vi.fn(),
  mergeLocalBranch: state.mergeBranch,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@multica/ui/lib/clipboard", () => ({ copyText: state.copyText }));

import { IssueBranchesSection, deliveredBranches } from "./issue-branches-section";

const detail = en.detail;

function task(overrides: Record<string, unknown>) {
  return {
    id: "task-1",
    issue_id: "issue-1",
    branch_name: "",
    work_dir: "",
    durable_work_dir: "",
    created_at: "2026-08-01T10:00:00Z",
    status: "completed",
    ...overrides,
  };
}

beforeEach(() => {
  state.tasks = [];
  state.branches = { ok: true, branches: [] };
  state.mergedBranches = {};
  state.inspectable = true;
  state.mergeBranch.mockReset().mockResolvedValue({ ok: true, reason: "merged" });
  state.copyText.mockReset().mockResolvedValue(true);
});

describe("deliveredBranches", () => {
  // A branch delivered twice is one row, dated by the run that landed last, or
  // the section would list the same pending merge again after every run.
  it("keeps one row per branch, newest delivery first", () => {
    const rows = deliveredBranches([
      task({ branch_name: "agent/eng-1/a", durable_work_dir: "/work/site", created_at: "2026-08-01T10:00:00Z" }),
      task({ branch_name: "agent/eng-1/a", durable_work_dir: "/work/site", created_at: "2026-08-02T10:00:00Z" }),
      task({ branch_name: "agent/eng-1/b", durable_work_dir: "/work/site", created_at: "2026-08-03T10:00:00Z" }),
    ] as never);
    expect(rows.map((row) => row.branch)).toEqual(["agent/eng-1/b", "agent/eng-1/a"]);
    expect(rows[1]?.deliveredAt).toBe("2026-08-02T10:00:00Z");
  });

  // In-place runs edit the folder directly and have no branch of their own.
  it("ignores runs that delivered no branch or no folder", () => {
    expect(
      deliveredBranches([
        task({ branch_name: "agent/eng-1/a", work_dir: "/tmp/worktree" }),
        task({ branch_name: "  ", durable_work_dir: "/work/site" }),
        task({ branch_name: "agent/eng-2/c", durable_work_dir: "" }),
      ] as never).map((row) => row.branch),
    ).toEqual(["agent/eng-1/a"]);
  });
});

describe("IssueBranchesSection", () => {
  // Names come with the runs, so every client shows the row; on this computer the
  // state comes from the folder itself.
  it("shows the delivered branch with its state on the computer holding it", () => {
    state.tasks = [task({ branch_name: "agent/eng-1/fix-pricing", durable_work_dir: "/work/site" })];
    state.branches = {
      ok: true,
      branches: [{ branch: "agent/eng-1/fix-pricing", state: "pending" }],
    };
    renderWithI18n(<IssueBranchesSection issueId="issue-1" />);

    expect(screen.getByText(detail.section_branches)).toBeInTheDocument();
    expect(screen.getByText("agent/eng-1/fix-pricing")).toBeInTheDocument();
    expect(screen.getByText(projectStrings.resources.branches_state_pending)).toBeInTheDocument();
  });

  it("merges through the folder the run delivered into", async () => {
    state.tasks = [task({ branch_name: "agent/eng-1/fix-pricing", durable_work_dir: "/work/site" })];
    state.branches = {
      ok: true,
      branches: [{ branch: "agent/eng-1/fix-pricing", state: "pending" }],
    };
    renderWithI18n(<IssueBranchesSection issueId="issue-1" />);

    fireEvent.click(screen.getByRole("button", { name: projectStrings.resources.branches_merge }));

    await waitFor(() =>
      expect(state.mergeBranch).toHaveBeenCalledWith("/work/site", "agent/eng-1/fix-pricing"),
    );
  });

  // The web app has no filesystem: the branch and its merge command still help,
  // a state nobody can check would be a guess.
  it("offers the merge command without a state when nothing local can be asked", () => {
    state.inspectable = false;
    state.tasks = [task({ branch_name: "agent/eng-1/fix-pricing", durable_work_dir: "/work/site" })];
    renderWithI18n(<IssueBranchesSection issueId="issue-1" />);

    expect(screen.getByText("agent/eng-1/fix-pricing")).toBeInTheDocument();
    expect(screen.queryByText(projectStrings.resources.branches_state_pending)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: projectStrings.resources.branches_merge }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: projectStrings.resources.branches_copy_merge.replace(
          "{{branch}}",
          "agent/eng-1/fix-pricing",
        ),
      }),
    );
    return waitFor(() =>
      expect(state.copyText).toHaveBeenCalledWith("git merge agent/eng-1/fix-pricing"),
    );
  });

  it("stays out of the sidebar when no run delivered a branch", () => {
    state.tasks = [task({ work_dir: "/work/site" })];
    renderWithI18n(<IssueBranchesSection issueId="issue-1" />);
    expect(screen.queryByText(detail.section_branches)).not.toBeInTheDocument();
  });
});
