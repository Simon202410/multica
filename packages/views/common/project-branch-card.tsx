"use client";

import { useState, type ReactNode } from "react";
import { useActorName } from "@multica/core/workspace/hooks";
import type { ProjectBranchIssue } from "@multica/core/types";
import { ArrowRight, Check, ChevronRight, Clock, Copy, Upload, GitBranch, GitMerge, CircleHelp } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button } from "@multica/ui/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@multica/ui/components/ui/collapsible";
import { useLocale, useT, useTimeAgo } from "../i18n";
import { AppLink } from "../navigation";
import { pushLocalBranch, type LocalPushTarget, type LocalBranch } from "../platform/local-branches";
import { ActorAvatar } from "./actor-avatar";
import { BranchTargetMenu, useBranchTarget } from "./local-branch-target";
import { BranchMergeFailure, useLocalBranchActions } from "./local-branch-row";

const fileStatusLetters: Record<string, string> = { added: "A", modified: "M", deleted: "D", renamed: "R" };

type BranchIssue = Pick<ProjectBranchIssue, "assignee_type" | "assignee_id" | "title" | "status">;

export function ProjectBranchCard({ projectId, branch: delivered, path, issues, chat, onMerged, checkingIssues, children }: {
  projectId: string;
  branch: LocalBranch;
  path: string;
  issues: BranchIssue[];
  checkingIssues?: boolean;
  chat?: { title: string; href: string };
  onMerged: () => void;
  children?: ReactNode;
}) {
  const { t } = useT("projects");
  const { t: ti } = useT("issues");
  const [pushing, setPushing] = useState<string | null>(null);
  const [pushError, setPushError] = useState<string | null>(null);
  const timeAgo = useTimeAgo();
  const locale = useLocale();
  const { getActorName } = useActorName();
  const choice = useBranchTarget(path, delivered);
  const { branch } = choice;
  const inProgress = issues.some((issue) => issue.status === "in_progress");
  const mergeDisabled = inProgress || checkingIssues || choice.waiting;
  const { merge, merging, failure, copyMerge } = useLocalBranchActions(path, branch, onMerged, undefined, mergeDisabled);
  const target = choice.selected || branch.merged_into || branch.target;
  const mergedLabel = t(($) => $.resources.branch_merged_into, { branch: choice.mergedTargets.join(", ") || target });
  const heading = chat?.title || (issues.length === 1 ? issues[0]?.title : undefined);
  const owners = new Map<string, { type: string; id: string; name: string }>();
  const hasUnassigned = issues.some((issue) => issue.assignee_id === null);
  for (const issue of issues) {
    if (issue.assignee_type && issue.assignee_id) {
      owners.set(issue.assignee_type + ":" + issue.assignee_id, {
        type: issue.assignee_type, id: issue.assignee_id, name: getActorName(issue.assignee_type, issue.assignee_id),
      });
    }
  }
  const date = branch.delivered_at && Number.isFinite(Date.parse(branch.delivered_at)) ? branch.delivered_at : null;
  const count = branch.files_total ?? branch.files?.length ?? 0;
  const canMerge = branch.state === "pending" && branch.target && branch.commit;
  const push = async (destination: LocalPushTarget) => {
    if (pushing || !delivered.commit || !destination.remote || !destination.destination) return;
    setPushing(destination.branch);
    setPushError(null);
    try {
      const result = await pushLocalBranch(path, delivered.branch, delivered.commit, destination);
      if (!result.ok) setPushError(result.reason === "stale_review" ? t(($) => $.resources.branches_stale) : t(($) => $.resources.branch_push_failed));
      await onMerged();
    } finally {
      setPushing(null);
    }
  };
  const StateIcon = branch.state === "merged" ? GitMerge : GitBranch;
  return (
    <article className="min-w-0 divide-y rounded-lg border bg-card">
      <div className="space-y-3 p-4">
        <header className="grid grid-cols-[minmax(0,1fr)_fit-content(48%)] items-start gap-3">
          <div className="flex min-w-0 items-start gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"><StateIcon className="size-4" aria-hidden="true" /></span>
            <div className="min-w-0 space-y-1">
              <h4 className="break-words text-body font-semibold leading-snug">
                {chat ? <AppLink className="hover:underline" href={chat.href}>{chat.title}</AppLink> : heading || <code className="break-all font-mono">{branch.branch}</code>}
              </h4>
              <div className="flex flex-wrap items-center gap-1.5 text-caption text-muted-foreground">
                {heading && <code className="min-w-0 break-all font-mono">{branch.branch}</code>}
                {target && <><ArrowRight aria-hidden="true" className="size-3 shrink-0" /><code className="break-all rounded-sm bg-muted px-1 font-mono">{target}</code></>}
                {branch.state === "pending" && <IconButton label={t(($) => $.resources.branches_copy_merge, { branch: branch.branch })} size="icon-xs" onClick={() => void copyMerge()}><Copy /></IconButton>}
              </div>
            </div>
          </div>
          <div className="flex min-w-0 flex-col items-end gap-1.5 text-right">
            <div className="flex min-w-0 max-w-full items-center gap-0.5">
            {canMerge ? <Button size="sm" variant="secondary" disabled={merging || mergeDisabled} title={inProgress ? t(($) => $.resources.branch_task_in_progress) : undefined} onClick={() => void merge()} className="max-w-full"><GitMerge className="size-3.5" /><span className="truncate">{merging ? t(($) => $.resources.branches_merging) : t(($) => $.resources.branches_merge_into, { target })}</span></Button> : branch.state === "merged" && delivered.targets?.some((name) => name !== delivered.branch) ? null : (
              <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-caption font-medium">
                {branch.state === "merged" ? <Check className="size-3.5 text-success" aria-hidden="true" /> : <CircleHelp className="size-3.5 text-muted-foreground" aria-hidden="true" />}
                {branch.state === "merged" ? mergedLabel : branch.state === "pending" ? t(($) => $.resources.branch_group_pending) : t(($) => $.resources.branch_group_check)}
              </span>
            )}
            <BranchTargetMenu branch={delivered} selected={target || ""} onSelect={choice.select} disabled={merging} label={branch.state === "merged" ? mergedLabel : undefined} />
            </div>
            {branch.state === "merged" && delivered.push_targets?.map((destination) => {
              const remote = destination.remote && destination.destination ? destination.remote + "/" + destination.destination : null;
              if (!remote) return <span key={destination.branch} className="text-caption text-muted-foreground">{t(($) => $.resources.branch_no_push_remote, { branch: destination.branch })}</span>;
              if (destination.pushed) return <span key={destination.branch} className="break-all text-caption text-muted-foreground">{t(($) => $.resources.branch_pushed_to, { remote })}</span>;
              const label = t(($) => $.resources.branch_push_to, { remote });
              return <Button key={destination.branch} size="sm" variant="secondary" className="max-w-full" title={destination.branch + " → " + remote} disabled={!!pushing || !delivered.commit} aria-busy={pushing === destination.branch} onClick={() => void push(destination)}>
                <Upload aria-hidden="true" className="size-3.5" /><span className="truncate">{label}</span>
              </Button>;
            })}
            {pushError && <span role="alert" className="text-caption text-destructive">{pushError}</span>}
            {branch.state !== "merged" && choice.mergedTargets.length > 0 && <span className="break-all text-caption text-muted-foreground">{mergedLabel}</span>}
            {choice.failed && <span role="alert" className="text-caption text-destructive">{t(($) => $.resources.branches_stale)}</span>}
            {canMerge && inProgress && <span className="text-caption text-muted-foreground">{t(($) => $.resources.branch_task_in_progress)}</span>}
            {date && <time dateTime={date} title={t(($) => $.resources.branch_delivered_at) + " · " + new Date(date).toLocaleString(locale)} className="inline-flex flex-wrap items-center justify-end gap-1 text-caption text-muted-foreground">
              <Clock className="size-3 shrink-0" aria-hidden="true" />
              <span>{t(($) => $.resources.branch_delivered_at)}</span> {timeAgo(date)}
            </time>}
          </div>
        </header>
        {(branch.state === "missing" || branch.state === "unknown") && <p className="text-caption text-muted-foreground">{branch.state === "missing" ? t(($) => $.resources.branches_state_missing) : t(($) => $.resources.branches_state_unknown)}</p>}
        <dl className="flex flex-wrap gap-x-6 gap-y-3 border-t pt-3 text-caption">
          {issues.length > 0 && (
            <div className="flex min-w-0 items-center gap-2">
              <dt className="shrink-0 text-muted-foreground">{t(($) => $.resources.branch_task_assignees)}</dt>
              <dd className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                {Array.from(owners, ([key, owner]) => (
                  <span key={key} className="inline-flex min-w-0 items-center gap-1.5">
                    <ActorAvatar actorType={owner.type} actorId={owner.id} name={owner.name} size="xs" profileLink={false} />
                    <span className="break-all">{owner.name}</span>
                  </span>
                ))}
                {hasUnassigned && <span className="text-muted-foreground">{ti(($) => $.table.unassigned)}</span>}
                {!owners.size && !hasUnassigned && "—"}
              </dd>
            </div>
          )}
          <div className="flex min-w-0 items-center gap-2">
            <dt className="shrink-0 text-muted-foreground">{t(($) => $.resources.branch_last_delivered_by)}</dt>
            <dd className="flex min-w-0 items-center gap-1.5">
              {branch.agent_id ? <>
                <ActorAvatar actorType="agent" actorId={branch.agent_id} size="xs" profileLink={false} />
                <span className="break-all">{getActorName("agent", branch.agent_id)}</span>
              </> : "—"}
            </dd>
          </div>
        </dl>
        {failure && <BranchMergeFailure result={failure} projectId={projectId} agentId={delivered.agent_id} />}
      </div>
      {(children || count > 0) && <div className="space-y-1 px-4 py-2">
        {children}
        {count > 0 && <Collapsible>
          <CollapsibleTrigger className="group flex items-center gap-1.5 rounded-sm py-1 text-caption text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"><ChevronRight aria-hidden="true" className="size-3 transition-transform duration-150 group-aria-expanded:rotate-90 motion-reduce:transition-none" />{t(($) => $.resources.branches_files_toggle, { count })}<span className="font-mono text-success">+{branch.additions ?? 0}</span><span className="font-mono text-destructive">−{branch.deletions ?? 0}</span></CollapsibleTrigger>
          <CollapsibleContent><ul className="max-h-44 space-y-1 overflow-auto py-1 pl-5 text-caption">{branch.files?.map((file) => <li key={file.path} className="flex gap-2 font-mono"><span className="text-muted-foreground">{fileStatusLetters[file.status] ?? "?"}</span><span className="break-all">{file.path}</span></li>)}</ul></CollapsibleContent>
        </Collapsible>}
      </div>}
    </article>
  );
}
