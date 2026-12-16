"use client";

import { useCallback } from "react";
import { toast } from "sonner";
import { dispatchReasonCode } from "@multica/core/api";
import { useRetryChatTask } from "@multica/core/chat/mutations";
import { useT } from "../../i18n";

/**
 * Unmount-safe retry trigger for failed/cancelled chat turns. Shared by both
 * the full ChatPage and the floating ChatWindowMessages surface.
 */
export function useRetryChatTurn(sessionId: string | null) {
  const { t } = useT("chat");
  const retryChatTask = useRetryChatTask();

  return useCallback(
    (taskId: string) => {
      if (!sessionId) return undefined;
      return retryChatTask.mutateAsync({ sessionId, taskId }).catch((err) => {
        const code = dispatchReasonCode(err);
        if (code === "invocation_not_allowed") {
          toast.error(t(($) => $.message_list.retry_blocked_toast));
        } else if (code === "runtime_required") {
          toast.error(t(($) => $.input.runtime_required_toast));
        } else if (code === "runtime_access_denied") {
          toast.error(t(($) => $.input.runtime_access_denied_toast));
        } else {
          toast.error(t(($) => $.message_list.retry_failed_toast));
        }
        throw err;
      });
    },
    [retryChatTask, sessionId, t],
  );
}
