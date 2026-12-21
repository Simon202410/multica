"use client";

import { useState } from "react";
import { toast } from "sonner";
import { useCreateComment } from "@multica/core/issues/mutations";
import { useT } from "../i18n";
import { escapeMarkdownLabel } from "../editor/utils/escape-markdown-label";

export interface BranchConflictAgent {
  type: "agent" | "squad";
  id: string;
  name: string;
}

export interface AssigneeRef {
  type?: string | null;
  id?: string | null;
}

/**
 * Pick the agent or squad to mention on an existing issue when a branch merge
 * fails: prefer the owning issue's agent/squad assignee, then the agent that
 * delivered the branch, then any other linked issue's agent/squad assignee.
 */
export function resolveBranchAgent(
  primaryAssignee: AssigneeRef | undefined,
  deliveredAgentId: string | null | undefined,
  fallbackAssignees: readonly AssigneeRef[] | undefined,
  getActorName: (type: string, id: string) => string,
): BranchConflictAgent | null {
  if (primaryAssignee?.id && (primaryAssignee.type === "agent" || primaryAssignee.type === "squad")) {
    return {
      type: primaryAssignee.type,
      id: primaryAssignee.id,
      name: getActorName(primaryAssignee.type, primaryAssignee.id),
    };
  }
  const trimmedDelivered = deliveredAgentId?.trim();
  if (trimmedDelivered) {
    return {
      type: "agent",
      id: trimmedDelivered,
      name: getActorName("agent", trimmedDelivered),
    };
  }
  for (const candidate of fallbackAssignees ?? []) {
    if (candidate.id && (candidate.type === "agent" || candidate.type === "squad")) {
      return {
        type: candidate.type,
        id: candidate.id,
        name: getActorName(candidate.type, candidate.id),
      };
    }
  }
  return null;
}

export function formatBranchConflictComment(
  agent: BranchConflictAgent,
  instruction: string,
  diagnostics: string,
): string {
  const mention = `[@${escapeMarkdownLabel(agent.name)}](mention://${agent.type}/${agent.id})`;
  const fence = "~".repeat(Math.max(3, ...(diagnostics.match(/~+/g) ?? []).map((run) => run.length + 1)));
  return [mention, instruction, "", fence + "text", diagnostics, fence].join("\n");
}

/**
 * Post a merge-conflict resolution comment directly on the owning issue so the
 * agent resolves the conflict in-place instead of spawning a standalone issue.
 */
export function useAskAgentOnIssue(issueId: string | undefined) {
  const { t } = useT("issues");
  const createComment = useCreateComment(issueId ?? "");
  const [askingBranch, setAskingBranch] = useState<string | null>(null);

  const askAgent = (
    agent: BranchConflictAgent,
    branch: string,
    target: string,
    diagnostics: string,
    instruction?: string,
  ) => {
    if (!issueId || askingBranch) return;
    setAskingBranch(branch);
    const content = formatBranchConflictComment(
      agent,
      instruction ?? t(($) => $.detail.branches_agent_instruction, { branch, target }),
      diagnostics,
    );
    // Unmount-safe: cards, dialogs, and popovers can unmount before the POST settles.
    void createComment
      .mutateAsync({ content })
      .then(
        () => {
          toast.success(t(($) => $.detail.branches_agent_asked, { name: agent.name }));
        },
        (error) => {
          toast.error(t(($) => $.detail.branches_agent_ask_failed), {
            description: error instanceof Error ? error.message : undefined,
          });
        },
      )
      .finally(() => setAskingBranch(null));
  };

  return { askAgent, askingBranch };
}
