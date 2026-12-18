import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useModalStore } from "@multica/core/modals";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderWithI18n } from "../test/i18n";
import { ProjectBranches } from "./project-branches";

const mocks = vi.hoisted(() => ({ upstream: vi.fn(), pull: vi.fn(), list: vi.fn(), merge: vi.fn(), push: vi.fn(), deliveries: vi.fn(), createComment: vi.fn() }));
vi.mock("@multica/core/workspace/hooks", () => ({ useActorName: () => ({ getActorName: (_type: string, id: string) => "Name " + id, getActorAvatarUrl: (_type: string, id: string) => "https://example.test/avatars/" + id, getActorInitials: () => "A" }) }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "space" }));
vi.mock("@multica/core/issues/mutations", () => ({
  useCreateComment: (issueId: string) => ({
    mutateAsync: (vars: { content: string }) => mocks.createComment(issueId, vars),
  }),
}));
vi.mock("@multica/core/paths", async (original) => ({ ...await original<typeof import("@multica/core/paths")>(), useWorkspacePaths: () => ({ chat: () => "/chat", issueDetail: (ref: string) => "/issues/" + ref }) }));
vi.mock("@multica/core/chat/queries", () => ({ chatSessionsOptions: () => ({ queryKey: ["chats"], queryFn: async () => [] }) }));
vi.mock("@multica/core/issues/queries", () => ({ issueListOptions: () => ({ queryKey: ["issues"], queryFn: async () => [{ id: "first", project_id: "project", title: "First change", identifier: "DEV-1", status: "done" }] }) }));
vi.mock("../navigation", () => ({ AppLink: (props: React.ComponentProps<"a">) => <a {...props} /> }));
vi.mock("@multica/core/issue-statuses/hooks", () => ({ useIssueStatuses: () => ({ categoryOf: () => "started", iconOf: () => null, colorOf: () => null }) }));
vi.mock("../issues/utils/status-label", () => ({ useStatusLabel: () => (status: string) => status }));
vi.mock("../platform", () => ({ useLocalDaemonStatus: () => ({ daemonId: "local" }) }));
vi.mock("../platform/local-branches", () => ({ inspectUpstream: mocks.upstream, pullUpstream: mocks.pull, canInspectLocalBranches: () => true, listLocalBranches: mocks.list, mergeLocalBranch: mocks.merge, pushLocalBranch: mocks.push }));
vi.mock("@multica/core/projects", () => ({ projectResourceBranchIssuesOptions: () => ({ queryKey: ["branch-issues"], queryFn: mocks.deliveries }), projectResourcesOptions: () => ({ queryKey: ["folders"], queryFn: async () => [
  { id: "folder", resource_type: "local_directory", resource_ref: { local_path: "/repo", daemon_id: "local" } },
  { id: "remote", resource_type: "local_directory", resource_ref: { local_path: "/other", daemon_id: "other" } },
] }) }));

describe("chat branch delivery", () => {
  const branch = { branch: "agent/chat", workspace_id: "space", conversation_id: "chat", task_id: "latest", state: "pending", commit: "abc", target: "release" };
  beforeEach(() => { vi.clearAllMocks(); mocks.upstream.mockResolvedValue(null); mocks.deliveries.mockResolvedValue([]); mocks.createComment.mockResolvedValue({}); });
  function renderTurn() {
    return renderWithI18n(<QueryClientProvider client={new QueryClient()}><ProjectBranches projectId="project" conversationId="chat" taskId="latest" /></QueryClientProvider>);
  }
  it("only offers the current turn's local delivery, using the reviewed source and target", async () => {
    mocks.list.mockResolvedValue({ ok: true, branches: [branch, { ...branch, branch: "previous", task_id: "old" }, { ...branch, branch: "other workspace", workspace_id: "other" }, { ...branch, branch: "other chat", conversation_id: "other" }] });
    mocks.merge.mockResolvedValue({ ok: true, reason: "merged" });
    renderTurn();
    fireEvent.click(await screen.findByRole("button", { name: "Merge into release" }));
    expect(mocks.merge).toHaveBeenCalledWith("/repo", "agent/chat", "release", "abc");
    expect(mocks.list).not.toHaveBeenCalledWith("/other");
    expect(screen.queryByText("previous")).not.toBeInTheDocument();
  });
  it("expands distinct related issues into links to their own details", async () => {
    mocks.list.mockResolvedValue({ ok: true, branches: [{ ...branch, conversation_id: "first" }] });
    mocks.deliveries.mockResolvedValue([
      { branch: branch.branch, id: "first", identifier: "DEV-1", title: "First change", status: "done" },
      { branch: branch.branch, id: "second", identifier: "DEV-2", title: "Second change", status: "in_review", stage: 2, assignee_type: "agent", assignee_id: "Reviewer" },
      { branch: "another", id: "third", identifier: "DEV-3", title: "Unrelated", status: "done" },
    ]);
    renderWithI18n(<QueryClientProvider client={new QueryClient()}><ProjectBranches projectId="project" /></QueryClientProvider>);
    const trigger = await screen.findByRole("button", { name: "Related issues (2)" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    expect(await screen.findByRole("link", { name: /First change/ })).toHaveAttribute("href", "/issues/DEV-1");
    expect(screen.getByRole("link", { name: /Second change/ })).toHaveAttribute("href", "/issues/DEV-2");
    expect(within(screen.getByRole("link", { name: /Second change/ })).getByText("Stage 2")).toBeInTheDocument();
    expect(within(screen.getByRole("link", { name: /Second change/ })).getByText("Name Reviewer")).toBeInTheDocument();
    expect(screen.queryByText("Unrelated")).not.toBeInTheDocument();
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });
  it("groups deliveries by state and shows their actual agent, task owners and delivery time", async () => {
    const name = "agent/worktree/keep-drafts-when-reconnecting-to-a-project";
    mocks.list.mockResolvedValue({ ok: true, branches: [
      { ...branch, branch: "agent/editor/restore-tabs", state: "merged", merged_into: "main", delivered_at: "2026-12-09T08:15:00Z", agent_id: "Editor" },
      { ...branch, branch: name, target: "main", delivered_at: "2026-12-11T03:00:00Z", agent_id: "Editor", files_total: 2, files: [{ path: "src/drafts.ts", status: "modified" }, { path: "src/drafts.test.ts", status: "added" }], additions: 18, deletions: 4 },
      { ...branch, branch: "agent/editor/recovered", state: "missing" },
    ] });
    mocks.deliveries.mockResolvedValue([
      { branch: name, id: "drafts", title: "Restore drafts after reconnecting", identifier: "DEV-4", status: "in_review", assignee_type: "member", assignee_id: "Alex" },
      { branch: name, id: "draft-tests", title: "Cover draft recovery", identifier: "DEV-5", status: "todo", assignee_type: "member", assignee_id: "Sam" },
    ]);
    renderWithI18n(<QueryClientProvider client={new QueryClient()}><ProjectBranches projectId="project" /></QueryClientProvider>);
    await screen.findByText("Name Alex");
    expect(screen.getByText("Name Sam")).toBeInTheDocument();
    const headings = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
    expect(headings).toEqual(["Unmerged", "Needs review", "Merged"]);
    expect(screen.getAllByRole("article")).toHaveLength(3);
    expect(screen.getAllByText("Name Editor")).toHaveLength(2);
    expect(document.querySelector('time[datetime="2026-12-11T03:00:00Z"]')).not.toBeNull();
  });
  it("blocks a shared branch until its last in-progress issue moves to review", async () => {
    mocks.list.mockResolvedValue({ ok: true, branches: [branch] });
    const linked = [
      { branch: branch.branch, id: "first", identifier: "DEV-1", title: "First change", status: "done" },
      { branch: branch.branch, id: "second", identifier: "DEV-2", title: "Second change", status: "in_progress" },
    ];
    mocks.deliveries.mockResolvedValue(linked);
    const client = new QueryClient();
    renderWithI18n(<QueryClientProvider client={client}><ProjectBranches projectId="project" /></QueryClientProvider>);
    await screen.findByText("A related issue is in progress.");
    const merge = screen.getByRole("button", { name: "Merge into release" });
    expect(merge).toBeDisabled();
    fireEvent.click(merge);
    expect(mocks.merge).not.toHaveBeenCalled();
    mocks.deliveries.mockResolvedValue(linked.map((issue) => ({ ...issue, status: "in_review" })));
    await client.invalidateQueries({ queryKey: ["branch-issues"] });
    await waitFor(() => expect(merge).toBeEnabled());
    expect(screen.queryByText("A related issue is in progress.")).not.toBeInTheDocument();
  });
  it("appends conflict resolution to the original issue instead of opening a new task", async () => {
    mocks.list.mockResolvedValue({ ok: true, branches: [{ ...branch, conversation_id: "first", agent_id: "editor" }] });
    mocks.deliveries.mockResolvedValue([
      { branch: branch.branch, id: "first", identifier: "DEV-1", title: "First change", status: "in_review", assignee_type: "agent", assignee_id: "editor" },
    ]);
    mocks.merge.mockResolvedValue({ ok: false, reason: "conflict", message: "CONFLICT (content)", paths: ["draft.ts"] });
    const open = vi.spyOn(useModalStore.getState(), "open").mockImplementation(() => {});
    try {
      renderWithI18n(<QueryClientProvider client={new QueryClient()}><ProjectBranches projectId="project" /></QueryClientProvider>);
      fireEvent.click(await screen.findByRole("button", { name: "Merge into release" }));
      const ask = await screen.findByRole("button", { name: "Ask Name editor to resolve" });
      expect(screen.queryByRole("button", { name: /Assign conflict to an agent/ })).not.toBeInTheDocument();
      fireEvent.click(ask);
      await waitFor(() => expect(mocks.createComment).toHaveBeenCalledWith(
        "first",
        expect.objectContaining({
          content: expect.stringContaining("mention://agent/editor"),
        }),
      ));
      const content = String((mocks.createComment.mock.calls[0]?.[1] as { content: string }).content);
      expect(content).toContain("agent/chat @ abc → release\nconflict\nCONFLICT (content)\ndraft.ts");
      expect(open).not.toHaveBeenCalled();
    } finally { open.mockRestore(); }
  });
  it("deduplicates conflict actions in inline chat mode and replies in the chat", async () => {
    mocks.list.mockResolvedValue({ ok: true, branches: [{ ...branch, agent_id: "editor" }] });
    mocks.merge.mockResolvedValue({ ok: false, reason: "conflict", message: "CONFLICT (content)", paths: ["draft.ts"] });
    const onAskAgent = vi.fn().mockResolvedValue(undefined);
    const open = vi.spyOn(useModalStore.getState(), "open").mockImplementation(() => {});
    try {
      renderWithI18n(
        <QueryClientProvider client={new QueryClient()}>
          <ProjectBranches projectId="project" conversationId="chat" taskId="latest" onAskAgent={onAskAgent} />
        </QueryClientProvider>,
      );
      fireEvent.click(await screen.findByRole("button", { name: "Merge into release" }));
      const ask = await screen.findByRole("button", { name: "Ask agent to resolve" });
      expect(screen.queryByRole("button", { name: /Assign conflict to an agent/ })).not.toBeInTheDocument();
      fireEvent.click(ask);
      await waitFor(() => expect(onAskAgent).toHaveBeenCalledWith(expect.stringContaining("CONFLICT (content)")));
      expect(open).not.toHaveBeenCalled();
    } finally { open.mockRestore(); }
  });
  it("hands the failed merge to an editable task with its agent and Git diagnostics", async () => {
    mocks.list.mockResolvedValue({ ok: true, branches: [{ ...branch, agent_id: "editor" }] });
    mocks.merge.mockResolvedValue({ ok: false, reason: "conflict", message: "CONFLICT (content)", paths: ["draft.ts"] });
    const open = vi.spyOn(useModalStore.getState(), "open").mockImplementation(() => {});
    try {
      renderWithI18n(<QueryClientProvider client={new QueryClient()}><ProjectBranches projectId="project" /></QueryClientProvider>);
      fireEvent.click(await screen.findByRole("button", { name: "Merge into release" }));
      fireEvent.click(await screen.findByRole("button", { name: /Assign conflict to an agent/ }));
      expect(open).toHaveBeenCalledWith("create-issue", expect.objectContaining({
        isolated_draft: true, project_id: "project", assignee_type: "agent", assignee_id: "editor",
        initial_title: expect.stringContaining("agent/chat → release"),
        initial_description: expect.stringContaining("agent/chat @ abc → release\nconflict\nCONFLICT (content)\ndraft.ts"),
      }));
    } finally { open.mockRestore(); }
  });
  it("previews a second target before merging an already merged branch", async () => {
    const delivered = { ...branch, state: "merged", merged_into: "main", merged_targets: ["main"], targets: ["main", "release", branch.branch] };
    mocks.list.mockImplementation(async (_path, _source, target) => ({ ok: true, branches: [target ? { ...branch, target, target_commit: "reviewed-release" } : delivered] }));
    mocks.merge.mockResolvedValue({ ok: true, reason: "merged" });
    renderWithI18n(<QueryClientProvider client={new QueryClient()}><ProjectBranches projectId="project" /></QueryClientProvider>);
    fireEvent.click(await screen.findByRole("button", { name: /Merged.*main/i }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "release" }));
    const merge = await screen.findByRole("button", { name: "Merge into release" });
    await waitFor(() => expect(merge).toBeEnabled());
    expect(mocks.merge).not.toHaveBeenCalled();
    fireEvent.click(merge);
    expect(mocks.merge).toHaveBeenCalledWith("/repo", branch.branch, "release", "abc", "reviewed-release");
  });
  it("pushes the reviewed target and moves the card into Merged & pushed", async () => {
    const target = { branch: "main", remote: "origin", destination: "main", commit: "main-tip", pushed: false };
    const merged = { ...branch, state: "merged", merged_into: "main", push_targets: [target] };
    mocks.list.mockResolvedValue({ ok: true, branches: [merged] });
    mocks.push.mockImplementation(async () => {
      mocks.list.mockResolvedValue({ ok: true, branches: [{ ...merged, pushed: true, push_targets: [{ ...target, pushed: true }] }] });
      return { ok: true };
    });
    renderWithI18n(<QueryClientProvider client={new QueryClient()}><ProjectBranches projectId="project" /></QueryClientProvider>);
    const push = await screen.findByRole("button", { name: "Push to origin/main" });
    expect(mocks.push).not.toHaveBeenCalled();
    fireEvent.click(push);
    expect(mocks.push).toHaveBeenCalledWith("/repo", branch.branch, branch.commit, target);
    expect(await screen.findByRole("heading", { name: "Merged & pushed" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Push to origin/main" })).not.toBeInTheDocument();
  });
  it("publishes a shared target once for all pending deliveries", async () => {
    const main = { branch: "main", remote: "origin", destination: "main", commit: "main-tip", pushed: false };
    const release = { ...main, branch: "release", destination: "stable", commit: "release-tip" };
    const delivery = { ...branch, state: "merged", merged_into: "main", push_targets: [release, main] };
    mocks.list.mockResolvedValue({ ok: true, branches: [
      delivery, { ...delivery, branch: "agent/second", commit: "second", push_targets: [main] },
      { ...delivery, branch: "agent/third", push_targets: [{ ...main, pushed: true }, release] },
    ] });
    mocks.push.mockResolvedValue({ ok: true });
    renderWithI18n(<QueryClientProvider client={new QueryClient()}><ProjectBranches projectId="project" /></QueryClientProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Push 2 pending to origin/main" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Push 2 pending to origin/main" })).toBeEnabled());
    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledWith("/repo", branch.branch, branch.commit, main);
    const section = screen.getByRole("heading", { name: "Merged" }).parentElement!;
    fireEvent.click(within(section).getByRole("button", { name: "Choose target branch" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "release" }));
    fireEvent.click(screen.getByRole("button", { name: "Push 2 pending to origin/stable" }));
    expect(mocks.push).toHaveBeenLastCalledWith("/repo", branch.branch, branch.commit, release);
  });
  it("uses the card's selected branch and its configured upstream for push", async () => {
    const main = { branch: "main", remote: "origin", destination: "main", commit: "main-tip", pushed: false };
    const release = { ...main, branch: "release", destination: "stable", commit: "release-tip" };
    const delivery = { ...branch, state: "merged", merged_into: "main", targets: ["main", "release"], push_targets: [main, release] };
    mocks.list.mockImplementation(async (_path, _source, target) => ({ ok: true, branches: [
      target ? { ...delivery, target, merged_into: target, target_commit: release.commit } : delivery,
    ] }));
    mocks.push.mockResolvedValue({ ok: true });
    renderWithI18n(<QueryClientProvider client={new QueryClient()}><ProjectBranches projectId="project" /></QueryClientProvider>);
    const card = within(await screen.findByRole("article"));
    expect(card.queryByRole("button", { name: "Push to origin/stable" })).toBeNull();
    fireEvent.click(card.getByRole("button", { name: "Choose target branch" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "release" }));
    const push = await card.findByRole("button", { name: "Push to origin/stable" });
    await waitFor(() => expect(push).toBeEnabled());
    expect(mocks.push).not.toHaveBeenCalled();
    fireEvent.click(push);
    expect(mocks.push).toHaveBeenCalledWith("/repo", branch.branch, branch.commit, release);
  });
  it("groups a delivery pushed to main with pushed cards even if another target is pending", async () => {
    const main = { branch: "main", remote: "origin", destination: "main", commit: "tip", pushed: true };
    const release = { ...main, branch: "release", pushed: false };
    const delivered = { ...branch, state: "merged", merged_into: "main", targets: ["main", "release"], push_targets: [main, release] };
    mocks.list.mockImplementation(async (_path, _source, target) => ({ ok: true, branches: [
      target ? { ...delivered, target, target_commit: "tip" } : delivered,
    ] }));
    renderWithI18n(<QueryClientProvider client={new QueryClient()}><ProjectBranches projectId="project" /></QueryClientProvider>);
    await screen.findByRole("heading", { name: "Merged & pushed" });
    fireEvent.click(within(screen.getByRole("article")).getByRole("button", { name: "Choose target branch" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "release" }));
    await screen.findByRole("heading", { name: "Merged" });
    expect(screen.queryByRole("heading", { name: "Merged & pushed" })).toBeNull();
  });
  it("offers upstream updates in an empty folder and hands pull conflicts to an agent", async () => {
    const review = { branch: "main", upstream: "origin/main", commit: "up", localCommit: "local", behind: 2 };
    mocks.upstream.mockResolvedValue(review);
    mocks.list.mockResolvedValue({ ok: true, branches: [] });
    mocks.pull.mockResolvedValue({ ok: false, reason: "conflict", paths: ["recipes.ts"] });
    const open = vi.spyOn(useModalStore.getState(), "open").mockImplementation(() => {});
    try {
      renderWithI18n(<QueryClientProvider client={new QueryClient()}><ProjectBranches projectId="project" /></QueryClientProvider>);
      fireEvent.click(await screen.findByRole("button", { name: "Pull updates" }));
      await waitFor(() => expect(mocks.pull).toHaveBeenCalledWith("/repo", review));
      fireEvent.click(await screen.findByRole("button", { name: /Assign conflict/ }));
      expect(open).toHaveBeenCalledWith("create-issue", expect.objectContaining({ project_id: "project", initial_description: expect.stringContaining("recipes.ts") }));
    } finally { open.mockRestore(); }
  });
  it("shows no merge for a turn without a new delivery", async () => {
    mocks.list.mockResolvedValue({ ok: true, branches: [{ ...branch, task_id: "old" }] });
    renderTurn();
    await waitFor(() => expect(mocks.list).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: /Merge into/ })).not.toBeInTheDocument();
  });
  it("renders hygiene preview on pending branches and persisted feedback on merged branches", async () => {
    mocks.list.mockResolvedValue({
      ok: true,
      branches: [
        {
          ...branch,
          branch: "agent/dr/g-69",
          state: "pending",
          hygiene: {
            gitignore_added: [".agent-tmp/", ".g68-work/"],
            auto_cleaned: [{ path: ".agent-tmp", is_dir: true, file_count: 10, reason: "agent_temp_dir", source: "both" }],
            uncertain: [{ path: "artifacts", is_dir: true, file_count: 2, reason: "ambiguous_temp_dir", disposition: "preview" }],
          },
        },
        {
          ...branch,
          branch: "agent/dr/g-70",
          state: "merged",
          merged_into: "main",
          hygiene: {
            gitignore_added: [".agent-tmp/"],
            uncertain: [{ path: "scratch-home-top.png", is_dir: false, file_count: 1, reason: "scratch_file", disposition: "working_tree" }],
          },
        },
      ],
    });
    renderWithI18n(<QueryClientProvider client={new QueryClient()}><ProjectBranches projectId="project" /></QueryClientProvider>);
    expect(await screen.findByText(/Will auto-add to \.gitignore on merge: \.agent-tmp\/, \.g68-work\//)).toBeInTheDocument();
    expect(screen.getByText(/Uncertain paths will be kept uncommitted for you to review: artifacts\//)).toBeInTheDocument();
    expect(screen.getByText(/Auto-added to \.gitignore: \.agent-tmp\//)).toBeInTheDocument();
    expect(screen.getByText(/Uncertain paths left uncommitted in your working tree.*scratch-home-top\.png/)).toBeInTheDocument();
  });
});
