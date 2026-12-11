import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderWithI18n } from "../test/i18n";
import { ProjectBranches } from "./project-branches";

const mocks = vi.hoisted(() => ({ list: vi.fn(), merge: vi.fn() }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "space" }));
vi.mock("@multica/core/paths", () => ({ useWorkspacePaths: () => ({ chat: () => "/chat" }), issueRouteRef: vi.fn() }));
vi.mock("../platform", () => ({ useLocalDaemonStatus: () => ({ daemonId: "local" }) }));
vi.mock("../platform/local-branches", () => ({ canInspectLocalBranches: () => true, listLocalBranches: mocks.list, mergeLocalBranch: mocks.merge }));
vi.mock("@multica/core/projects", () => ({ projectResourcesOptions: () => ({ queryKey: ["folders"], queryFn: async () => [
  { id: "folder", resource_type: "local_directory", resource_ref: { local_path: "/repo", daemon_id: "local" } },
  { id: "remote", resource_type: "local_directory", resource_ref: { local_path: "/other", daemon_id: "other" } },
] }) }));

describe("chat branch delivery", () => {
  const branch = { branch: "agent/chat", workspace_id: "space", conversation_id: "chat", task_id: "latest", state: "pending", commit: "abc", target: "release" };
  beforeEach(() => { vi.clearAllMocks(); });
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
  it("shows no merge for a turn without a new delivery", async () => {
    mocks.list.mockResolvedValue({ ok: true, branches: [{ ...branch, task_id: "old" }] });
    renderTurn();
    await waitFor(() => expect(mocks.list).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: /Merge into/ })).not.toBeInTheDocument();
  });
});
