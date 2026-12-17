import { Ban, CheckCircle2, CirclePause, XCircle } from "@multica/ui/icons";
import type { AgentTask } from "@multica/core/types";

// Terminal-status glyph for one agent run. Shared by the execution log rows
// and the Runs dialog so a run carries the same mark wherever it is listed.
// A budget-paused run uses the neutral pause mark even though its persisted
// compatibility status is failed. Non-terminal statuses render nothing: those rows carry a live
// timer or a status word instead, and a glyph next to either reads as a
// second, contradictory status.
export function TaskStatusIcon({ status, failureReason }: {
  status: AgentTask["status"];
  failureReason?: string | null;
}) {
  switch (status) {
    case "completed":
      return <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-success" />;
    case "failed":
      if (failureReason === "agent_blocked") {
        return <CirclePause aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />;
      }
      return <XCircle aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-destructive" />;
    case "cancelled":
      return <Ban aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />;
    default:
      return null;
  }
}
