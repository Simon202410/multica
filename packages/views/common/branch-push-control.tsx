"use client";

import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { Check, Upload } from "@multica/ui/icons";
import { useT } from "../i18n";
import type { LocalPushTarget } from "../platform/local-branches";
import { TargetMenu } from "./local-branch-target";

export function BranchPushControl({ branch, destination, targets, scopeKey, onSelect, onPush, busy, disabled, reviewing, count }: {
  branch: string;
  destination?: LocalPushTarget;
  targets: string[];
  scopeKey?: string;
  onSelect: (branch: string) => void;
  onPush: () => void;
  busy: boolean;
  disabled: boolean;
  reviewing?: boolean;
  count?: number;
}) {
  const { t } = useT("projects");
  const configured = !!destination?.remote && !!destination.destination;
  const upstream = configured ? destination.remote + "/" + destination.destination : branch;
  const pushed = count === undefined && destination?.pushed;
  const hint = destination && !configured ? t(($) => $.resources.branch_no_push_remote, { branch })
    : count !== undefined ? t(($) => $.resources.branch_bulk_push, { count, remote: upstream })
    : t(($) => $.resources.branch_push_to, { remote: upstream });
  const label = pushed ? t(($) => $.resources.branch_pushed_to, { remote: branch })
    : t(($) => $.resources.branch_push_to, { remote: branch });
  return <div className="inline-flex min-w-0 max-w-48 items-center sm:max-w-64 [&>:first-child:not(:last-child)]:rounded-r-none [&>:last-child:not(:first-child)]:rounded-l-none [&>:last-child:not(:first-child)]:border-l-border">
    {pushed ? <span title={upstream} className="inline-flex min-w-0 items-center gap-1 px-2 text-caption text-muted-foreground">
      <Check aria-hidden="true" className="size-3.5 shrink-0 text-success" /><span className="truncate">{label}</span>
    </span> : <Button size="xs" variant="secondary" className="min-w-0 shrink" title={hint} aria-label={hint} aria-busy={busy}
      disabled={disabled || busy || reviewing || !configured || count === 0} onClick={onPush}>
      {busy ? <Spinner className="size-3.5" /> : <Upload aria-hidden="true" className="size-3.5" />}<span className="truncate">{label}</span>
      {count !== undefined && count > 0 && <span aria-hidden="true" className="border-l border-border pl-1.5 tabular-nums text-muted-foreground">{count}</span>}
    </Button>}
    {targets.some((name) => name !== branch) && <TargetMenu targets={targets} scopeKey={scopeKey} selected={branch} onSelect={onSelect} disabled={busy || disabled} ariaLabel={t(($) => $.resources.branch_choose_target)} />}
  </div>;
}
