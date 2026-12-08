/**
 * Agents the signed-in member can actually trigger in the active workspace.
 *
 * Sending a chat message enqueues a run, so the list has to pass the shared
 * `canAssignAgentToIssue` invoke gate — an admin-style local list would let
 * the user pick a personal agent and then get a 403 on send (MUL-6380).
 * Archived agents stay hidden. Shared by the chat tab and the native agent
 * picker sheet so both read the same rule.
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { canAssignAgentToIssue } from "@multica/core/permissions/rules";
import type { Agent } from "@multica/core/types";
import { useAuthStore } from "@/data/auth-store";
import { useWorkspaceStore } from "@/data/workspace-store";
import { agentListOptions } from "@/data/queries/agents";
import { memberListOptions } from "@/data/queries/members";

interface AssignableAgents {
  agents: Agent[];
  isPending: boolean;
}

export function useAssignableAgents(): AssignableAgents {
  const wsId = useWorkspaceStore((s) => s.currentWorkspaceId);
  const userId = useAuthStore((s) => s.user?.id);

  const { data: agents = [], isFetched: agentsFetched } = useQuery(
    agentListOptions(wsId),
  );
  const { data: members = [], isFetched: membersFetched } = useQuery(
    memberListOptions(wsId),
  );

  const role = members.find((m) => m.user_id === userId)?.role ?? null;

  const assignable = useMemo(
    () =>
      agents.filter(
        (a) =>
          !a.archived_at &&
          canAssignAgentToIssue(a, { userId: userId ?? null, role }).allowed,
      ),
    [agents, userId, role],
  );

  return {
    agents: assignable,
    isPending: !agentsFetched || !membersFetched,
  };
}
