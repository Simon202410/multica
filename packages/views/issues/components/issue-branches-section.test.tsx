// @vitest-environment jsdom

import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useModalStore } from "@multica/core/modals";
import { renderWithI18n } from "../../test/i18n";
import en from "../../locales/en/issues.json";
import projectStrings from "../../locales/en/projects.json";

const state = vi.hoisted(() => ({
  tasks: [] as unknown[],
  branches: { ok: true, branches: [] as unknown[] } as unknown,
  mergedBranches: {} as Record<string, unknown>,
  resources: [] as unknown[],
  daemonId: "daemon-1",
  inspectable: true,
  mergeBranch: vi.fn(),
  pushBranch: vi.fn(),
  copyText: vi.fn(),
  toastWarning: vi.fn(),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
  createComment: vi.fn(),
  updateResource: vi.fn(),
  invalidateQueries: vi.fn(),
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
            : key === "folders"
              ? state.resources
            : undefined;
    // Apply `select` like the real hook, or a row would receive the raw answer
    // its caller expects to have shaped.
    return { data: options?.select ? options.select(data) : data };
  },
  queryOptions: (options: unknown) => options,
  useQueryClient: () => ({ invalidateQueries: state.invalidateQueries }),
}));

vi.mock("@multica/core/projects", () => ({
  projectResourcesOptions: () => ({ queryKey: ["folders"] }),
  projectResourceBranchIssuesOptions: () => ({ queryKey: ["branch-issues"] }),
  useUpdateProjectResource: () => ({ mutateAsync: state.updateResource, isPending: false }),
}));
vi.mock("../../platform/use-local-daemon-status", () => ({
  useLocalDaemonStatus: () => ({ daemonId: state.daemonId, deviceName: "Test Mac", running: true }),
}));
vi.mock("@multica/core/issues/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@multica/core/issues/queries")>()),
  issueTasksOptions: () => ({ queryKey: ["issue-tasks"], queryFn: vi.fn() }),
}));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "workspace-1" }));
vi.mock("@multica/core/issues/mutations", () => ({
  useCreateComment: () => ({ mutateAsync: state.createComment }),
}));
vi.mock("@multica/core/workspace/hooks", () => ({
  useActorName: () => ({ getActorName: (type: string, id: string) => (type === "agent" && id === "agent-1" ? "Dr-设计师" : "Someone") }),
}));
vi.mock("../../platform/local-branches", () => ({
  canInspectLocalBranches: () => state.inspectable,
  listLocalBranches: vi.fn(),
  mergeLocalBranch: state.mergeBranch,
  pushLocalBranch: state.pushBranch,
}));
vi.mock("sonner", () => ({
  toast: {
    success: state.toastSuccess,
    error: vi.fn(),
    warning: state.toastWarning,
    info: state.toastInfo,
  },
}));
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
  state.resources = [];
  state.daemonId = "daemon-1";
  state.inspectable = true;
  state.mergeBranch.mockReset().mockResolvedValue({ ok: true, reason: "merged" });
  state.pushBranch.mockReset().mockResolvedValue({ ok: true });
  state.copyText.mockReset().mockResolvedValue(true);
  state.toastWarning.mockReset();
  state.toastSuccess.mockReset();
  state.toastInfo.mockReset();
  state.createComment.mockReset().mockResolvedValue({});
  state.updateResource.mockReset().mockResolvedValue({});
  state.invalidateQueries.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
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
  function renderWithLocalResource(executionMode: "worktree" | "in_place", autoMerge?: boolean) {
    state.tasks = [task({ branch_name: "agent/eng-1/fix-pricing", durable_work_dir: "/work/site" })];
    state.resources = [{
      id: "resource-1",
      resource_type: "local_directory",
      resource_ref: {
        local_path: "/work/site",
        daemon_id: "daemon-1",
        execution_mode: executionMode,
        ...(autoMerge === undefined ? {} : { auto_merge: autoMerge }),
      },
    }];
    return renderWithI18n(<IssueBranchesSection issueId="issue-1" projectId="project-1" />);
  }

  it("shows worktree auto merge enabled by default", () => {
    renderWithLocalResource("worktree");

    expect(screen.getByRole("checkbox", { name: detail.git_auto_merge }).getAttribute("aria-checked")).toBe("true");
  });

  it("saves false when worktree auto merge is turned off", async () => {
    renderWithLocalResource("worktree");

    fireEvent.click(screen.getByRole("checkbox", { name: detail.git_auto_merge }));
    expect(screen.getByRole("checkbox", { name: detail.git_auto_merge })).toHaveAttribute("aria-checked", "false");

    await waitFor(() =>
      expect(state.updateResource).toHaveBeenCalledWith({
        resourceId: "resource-1",
        data: {
          resource_ref: expect.objectContaining({
            local_path: "/work/site",
            daemon_id: "daemon-1",
            execution_mode: "worktree",
            auto_merge: false,
          }),
        },
      }),
    );
  });

  it("renders a disabled worktree auto merge setting unchecked", () => {
    renderWithLocalResource("worktree", false);

    expect(screen.getByRole("checkbox", { name: detail.git_auto_merge }).getAttribute("aria-checked")).toBe("false");
  });

  it("offers pushing a merged worktree branch to its merged target", async () => {
    state.tasks = [task({ branch_name: "agent/eng-1/fix-pricing", durable_work_dir: "/work/site" })];
    state.resources = [{
      id: "resource-1",
      resource_type: "local_directory",
      resource_ref: { local_path: "/work/site", daemon_id: "daemon-1", execution_mode: "worktree" },
    }];
    state.branches = {
      ok: true,
      branches: [{
        branch: "agent/eng-1/fix-pricing",
        state: "merged",
        merged_into: "main",
        commit: "abc",
        push_targets: [{ branch: "main", commit: "abc", remote: "origin", destination: "main", pushed: false }],
      }],
    };
    renderWithLocalResource("worktree");

    const push = screen.getByRole("button", { name: projectStrings.resources.branch_push_to.replace("{{remote}}", "main") });
    fireEvent.click(push);

    await waitFor(() =>
      expect(state.pushBranch).toHaveBeenCalledWith(
        "/work/site",
        "agent/eng-1/fix-pricing",
        "abc",
        expect.objectContaining({ branch: "main", remote: "origin", destination: "main" }),
      ),
    );
    expect(screen.queryByText(detail.git_unpushed)).not.toBeInTheDocument();
  });

  it("offers handing a push conflict to the branch agent", async () => {
    state.tasks = [task({ branch_name: "agent/eng-1/fix-pricing", durable_work_dir: "/work/site" })];
    state.resources = [{
      id: "resource-1",
      resource_type: "local_directory",
      resource_ref: { local_path: "/work/site", daemon_id: "daemon-1", execution_mode: "worktree" },
    }];
    state.branches = {
      ok: true,
      branches: [{
        branch: "agent/eng-1/fix-pricing",
        state: "merged",
        merged_into: "main",
        commit: "abc",
        agent_id: "agent-1",
        push_targets: [{ branch: "main", commit: "def", remote: "origin", destination: "main", pushed: false }],
      }],
    };
    state.pushBranch.mockResolvedValueOnce({ ok: false, reason: "stale_review", message: "target changed" });
    renderWithLocalResource("worktree");

    fireEvent.click(screen.getByRole("button", { name: projectStrings.resources.branch_push_to.replace("{{remote}}", "main") }));
    expect(await screen.findByText(detail.git_push_conflict)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: projectStrings.resources.branches_ask_agent.replace("{{name}}", "Dr-设计师") }));
    await waitFor(() =>
      expect(state.createComment).toHaveBeenCalledWith({
        content: expect.stringContaining("commit and push it to the remote"),
      }),
    );
  });

  it("does not show auto merge for in-place resources", () => {
    renderWithLocalResource("in_place");

    expect(screen.queryByRole("checkbox", { name: detail.git_auto_merge })).toBeNull();
  });

  // Names come with the runs, so every client shows the row; on this computer the
  // state comes from the folder itself.
  it("shows the delivered branch with its state on the computer holding it", () => {
    state.tasks = [task({ branch_name: "agent/eng-1/fix-pricing", durable_work_dir: "/work/site" })];
    state.branches = {
      ok: true,
      branches: [{ branch: "agent/eng-1/fix-pricing", state: "pending", target: "main", commit: "abc" }],
    };
    renderWithI18n(<IssueBranchesSection issueId="issue-1" />);

    expect(screen.getByText(detail.section_git_management)).toBeInTheDocument();
    expect(screen.getByText("agent/eng-1/fix-pricing")).toBeInTheDocument();
    expect(screen.getByText(projectStrings.resources.branches_state_pending)).toBeInTheDocument();
  });

  it("merges through the folder the run delivered into", async () => {
    state.tasks = [task({ branch_name: "agent/eng-1/fix-pricing", durable_work_dir: "/work/site" })];
    state.branches = {
      ok: true,
      branches: [{ branch: "agent/eng-1/fix-pricing", state: "pending", target: "main", commit: "abc" }],
    };
    renderWithI18n(<IssueBranchesSection issueId="issue-1" />);

    fireEvent.click(screen.getByRole("button", { name: projectStrings.resources.branches_merge_into.replace("{{target}}", "main") }));

    await waitFor(() =>
      expect(state.mergeBranch).toHaveBeenCalledWith("/work/site", "agent/eng-1/fix-pricing", "main", "abc"),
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
      screen.queryByRole("button", { name: projectStrings.resources.branches_merge_into.replace("{{target}}", "main") }),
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

  // What merging would bring in is the question this row exists to answer, so the
  // list is one click away instead of the row being a bare name.
  it("summarizes the changed files and lists them on demand", () => {
    state.tasks = [task({ branch_name: "agent/eng-1/fix-pricing", durable_work_dir: "/work/site" })];
    state.branches = {
      ok: true,
      branches: [
        {
          branch: "agent/eng-1/fix-pricing",
          state: "pending", target: "main", commit: "abc",
          files: [
            { path: "src/pricing.ts", status: "added" },
            { path: "README.md", status: "modified" },
          ],
          files_total: 2,
          additions: 7,
          deletions: 1,
        },
      ],
    };
    renderWithI18n(<IssueBranchesSection issueId="issue-1" />);

    expect(
      screen.getByText(
        projectStrings.resources.branches_files_summary
          .replace("{{count}}", "2")
          .replace("{{added}}", "7")
          .replace("{{removed}}", "1"),
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("src/pricing.ts")).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: projectStrings.resources.branches_files_toggle.replace("{{count}}", "2"),
      }),
    );

    expect(screen.getByText("src/pricing.ts")).toBeInTheDocument();
    expect(screen.getByText("README.md")).toBeInTheDocument();
  });

  // Uncommitted edits are no reason to refuse a merge: git carries them across.
  // When it cannot replay them, the branch is still in — the row says so instead
  // of pretending the merge failed, and keeps the file list in the toast because
  // the row leaves the list once the branch counts as merged.
  it("warns when the merged branch could not keep the uncommitted edits", async () => {
    state.tasks = [task({ branch_name: "agent/eng-1/fix-pricing", durable_work_dir: "/work/site" })];
    state.branches = {
      ok: true,
      branches: [{ branch: "agent/eng-1/fix-pricing", state: "pending", target: "main", commit: "abc" }],
    };
    state.mergeBranch.mockResolvedValueOnce({
      ok: true,
      reason: "merged_stash_conflict",
      message: "src/pricing.ts",
    });
    renderWithI18n(<IssueBranchesSection issueId="issue-1" />);

    fireEvent.click(screen.getByRole("button", { name: projectStrings.resources.branches_merge_into.replace("{{target}}", "main") }));

    await waitFor(() =>
      expect(state.toastWarning).toHaveBeenCalledWith(
        projectStrings.resources.branches_merged_edits_conflict,
        { description: "src/pricing.ts" },
      ),
    );
  });

  // The run's own leftovers are often the only thing in the way; clearing the
  // byte-identical copies unblocks the merge, and the row says it happened.
  it("reports clearing untracked copies of the branch's own files", async () => {
    state.tasks = [task({ branch_name: "agent/eng-1/fix-pricing", durable_work_dir: "/work/site" })];
    state.branches = {
      ok: true,
      branches: [{ branch: "agent/eng-1/fix-pricing", state: "pending", target: "main", commit: "abc" }],
    };
    state.mergeBranch.mockResolvedValueOnce({
      ok: true,
      reason: "merged_cleaned_untracked",
      message: "assets/icon.txt",
    });
    renderWithI18n(<IssueBranchesSection issueId="issue-1" />);

    fireEvent.click(screen.getByRole("button", { name: projectStrings.resources.branches_merge_into.replace("{{target}}", "main") }));

    await waitFor(() =>
      expect(state.toastInfo).toHaveBeenCalledWith(
        projectStrings.resources.branches_merged_cleaned,
        { description: "assets/icon.txt" },
      ),
    );
  });

  it("names the untracked files standing in the way", async () => {
    state.tasks = [task({ branch_name: "agent/eng-1/fix-pricing", durable_work_dir: "/work/site" })];
    state.branches = {
      ok: true,
      branches: [{ branch: "agent/eng-1/fix-pricing", state: "pending", target: "main", commit: "abc" }],
    };
    state.mergeBranch.mockResolvedValueOnce({
      ok: false,
      reason: "untracked_conflict",
      message: "pricing.ts",
    });
    renderWithI18n(<IssueBranchesSection issueId="issue-1" />);

    fireEvent.click(screen.getByRole("button", { name: projectStrings.resources.branches_merge_into.replace("{{target}}", "main") }));

    expect(
      await screen.findByText(
        projectStrings.resources.branches_merge_failed_untracked.replace("{{files}}", "pricing.ts"),
      ),
    ).toBeInTheDocument();
  });

  // A folder can hold dozens of files in the way. The row names three and counts
  // the rest, so the refusal stays a sentence instead of a wall of paths.
  it("counts the untracked files it does not name", async () => {
    state.tasks = [task({ branch_name: "agent/eng-1/fix-pricing", durable_work_dir: "/work/site" })];
    state.branches = {
      ok: true,
      branches: [{ branch: "agent/eng-1/fix-pricing", state: "pending", target: "main", commit: "abc" }],
    };
    state.mergeBranch.mockResolvedValueOnce({
      ok: false,
      reason: "untracked_conflict",
      message: "a.ts, b.ts, c.ts, … (+2)",
      paths: ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"],
    });
    renderWithI18n(<IssueBranchesSection issueId="issue-1" />);

    fireEvent.click(screen.getByRole("button", { name: projectStrings.resources.branches_merge_into.replace("{{target}}", "main") }));

    expect(
      await screen.findByText(
        projectStrings.resources.branches_merge_failed_untracked.replace(
          "{{files}}",
          "a.ts, b.ts, c.ts",
        ),
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        projectStrings.resources.branches_merge_failed_untracked_more.replace("{{count}}", "2"),
      ),
    ).toBeInTheDocument();
  });

  // A merge this computer cannot finish is ordinary work for whoever is assigned.
  // The offer only exists after a refusal: before that there is nothing to hand
  // over, and the mention would be noise in the issue's history. It appends
  // directly to the original issue instead of opening a standalone new issue.
  it("offers the assigned agent after a merge git could not finish", async () => {
    state.tasks = [task({ branch_name: "agent/eng-1/fix-pricing", durable_work_dir: "/work/site" })];
    state.branches = {
      ok: true,
      branches: [{ branch: "agent/eng-1/fix-pricing", state: "pending", target: "main", commit: "abc", agent_id: "agent-1" }],
    };
    state.mergeBranch.mockResolvedValueOnce({
      ok: false,
      reason: "untracked_conflict",
      message: "pricing.ts",
    });
    const openModal = vi.spyOn(useModalStore.getState(), "open").mockImplementation(() => {});
    try {
      renderWithI18n(
        <IssueBranchesSection issueId="issue-1" assigneeType="agent" assigneeId="agent-1" />,
      );

      const askName = projectStrings.resources.branches_ask_agent.replace("{{name}}", "Dr-设计师");
      expect(screen.queryByRole("button", { name: askName })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: projectStrings.resources.branches_merge_into.replace("{{target}}", "main") }));

      const ask = await screen.findByRole("button", { name: askName });
      expect(
        screen.queryByRole("button", { name: projectStrings.resources.branch_conflict_task }),
      ).not.toBeInTheDocument();
      fireEvent.click(ask);

      await waitFor(() => expect(state.createComment).toHaveBeenCalled());
      const content = String((state.createComment.mock.calls[0]?.[0] as { content: string }).content);
      // The mention is what actually starts the run; the instruction is what it runs.
      expect(content).toContain("mention://agent/agent-1");
      expect(content).toContain("agent/eng-1/fix-pricing");
      expect(content).toContain(
        detail.branches_agent_instruction.replace("{{branch}}", "agent/eng-1/fix-pricing").replace("{{target}}", "main"),
      );
      expect(openModal).not.toHaveBeenCalled();
    } finally {
      openModal.mockRestore();
    }
  });

  // When a human owns the issue (e.g. during review) but an agent delivered the
  // branch, conflict resolution still appends under the original issue using
  // the delivering agent rather than creating a separate issue.
  it("falls back to the delivering agent on the original issue when assigned to a human", async () => {
    state.tasks = [
      task({
        branch_name: "agent/eng-1/fix-pricing",
        durable_work_dir: "/work/site",
        agent_id: "agent-1",
      }),
    ];
    state.branches = {
      ok: true,
      branches: [{ branch: "agent/eng-1/fix-pricing", state: "pending", target: "main", commit: "abc", agent_id: "agent-1" }],
    };
    state.mergeBranch.mockResolvedValueOnce({ ok: false, reason: "conflict", message: "CONFLICT" });
    renderWithI18n(
      <IssueBranchesSection issueId="issue-1" assigneeType="member" assigneeId="user-1" />,
    );

    fireEvent.click(screen.getByRole("button", { name: projectStrings.resources.branches_merge_into.replace("{{target}}", "main") }));

    const ask = await screen.findByRole("button", {
      name: projectStrings.resources.branches_ask_agent.replace("{{name}}", "Dr-设计师"),
    });
    expect(
      screen.queryByRole("button", { name: projectStrings.resources.branch_conflict_task }),
    ).not.toBeInTheDocument();
    fireEvent.click(ask);

    await waitFor(() => expect(state.createComment).toHaveBeenCalled());
    const content = String((state.createComment.mock.calls[0]?.[0] as { content: string }).content);
    expect(content).toContain("mention://agent/agent-1");
  });

  // A human assignee (or nobody) with no delivering agent has nobody to ask,
  // and still must not offer a standalone create-issue flow inside an issue.
  it("offers no agent when the issue is not assigned to one", async () => {
    state.tasks = [task({ branch_name: "agent/eng-1/fix-pricing", durable_work_dir: "/work/site" })];
    state.branches = {
      ok: true,
      branches: [{ branch: "agent/eng-1/fix-pricing", state: "pending", target: "main", commit: "abc" }],
    };
    state.mergeBranch.mockResolvedValueOnce({ ok: false, reason: "conflict" });
    renderWithI18n(
      <IssueBranchesSection issueId="issue-1" assigneeType="member" assigneeId="user-1" />,
    );

    fireEvent.click(screen.getByRole("button", { name: projectStrings.resources.branches_merge_into.replace("{{target}}", "main") }));

    expect(
      await screen.findByText(projectStrings.resources.branches_merge_failed_conflict),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: projectStrings.resources.branches_ask_agent.replace("{{name}}", "Someone"),
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: projectStrings.resources.branch_conflict_task }),
    ).not.toBeInTheDocument();
  });

  // Nothing here polls: every answer is a git process. A run that just finished
  // is the one event that moves a branch, so its state is asked for again.
  it("asks git again when a run changes", () => {
    state.tasks = [task({ branch_name: "agent/eng-1/fix-pricing", durable_work_dir: "/work/site" })];
    state.branches = {
      ok: true,
      branches: [{ branch: "agent/eng-1/fix-pricing", state: "pending", target: "main", commit: "abc" }],
    };
    const { rerender } = renderWithI18n(<IssueBranchesSection issueId="issue-1" />);
    state.invalidateQueries.mockClear();

    state.tasks = [
      task({ branch_name: "agent/eng-1/fix-pricing", durable_work_dir: "/work/site", status: "running" }),
    ];
    rerender(<IssueBranchesSection issueId="issue-1" />);

    expect(state.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["local-branches"] });
  });

  // A merge done in a terminal announces itself to nobody; the header asks.
  it("refreshes the branch state on request", async () => {
    state.tasks = [task({ branch_name: "agent/eng-1/fix-pricing", durable_work_dir: "/work/site" })];
    state.branches = {
      ok: true,
      branches: [{ branch: "agent/eng-1/fix-pricing", state: "pending", target: "main", commit: "abc" }],
    };
    renderWithI18n(<IssueBranchesSection issueId="issue-1" />);
    state.invalidateQueries.mockClear();

    fireEvent.click(screen.getByRole("button", { name: detail.branches_refresh }));

    await waitFor(() =>
      expect(state.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["local-branches"] }),
    );
    expect(state.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["github", "pull-requests", "merged-branches"],
    });
  });

  it("stays out of the sidebar when no run delivered a branch", () => {
    state.tasks = [task({ work_dir: "/work/site" })];
    renderWithI18n(<IssueBranchesSection issueId="issue-1" />);
    expect(screen.queryByText(detail.section_git_management)).not.toBeInTheDocument();
  });

  it("counts only the filtered branch when scoped to a single task result", () => {
    state.tasks = [
      task({ id: "task-1", branch_name: "agent/dr/branch-1", durable_work_dir: "/work/site", created_at: "2026-08-01T10:00:00Z" }),
      task({ id: "task-2", branch_name: "agent/dr/branch-2", durable_work_dir: "/work/site", created_at: "2026-08-01T10:15:00Z" }),
    ];
    state.branches = {
      ok: true,
      branches: [
        { branch: "agent/dr/branch-1", state: "pending", target: "main", commit: "aaa", task_id: "task-1" },
        { branch: "agent/dr/branch-2", state: "pending", target: "main", commit: "bbb", task_id: "task-2" },
      ],
    };
    renderWithI18n(<IssueBranchesSection issueId="issue-1" resultTaskId="task-2" />);
    expect(screen.getByText("agent/dr/branch-2")).toBeInTheDocument();
    expect(screen.queryByText("agent/dr/branch-1")).not.toBeInTheDocument();
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.queryByText("2")).not.toBeInTheDocument();
  });
});
