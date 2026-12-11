"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@multica/ui/components/ui/dropdown-menu";
import { listLocalBranches } from "../platform/local-branches";
import { useT } from "../i18n";
import type { LocalBranchRowBranch } from "./local-branch-row";

export function useBranchTarget<T extends LocalBranchRowBranch>(path: string, delivered: T, control?: { selected: string; select: (target: string) => void }) {
  const [localSelection, setLocalSelection] = useState("");
  const selected = control?.selected ?? localSelection;
  const setSelected = control?.select ?? setLocalSelection;
  const query = useQuery({
    queryKey: ["local-branches", path, "review", delivered.branch, selected, delivered.commit],
    queryFn: () => listLocalBranches(path, delivered.branch, selected),
    enabled: !!selected,
    retry: false,
  });
  const review = selected && query.data?.ok ? query.data.branches.find((item) => item.branch === delivered.branch && item.target === selected && item.target_commit) : undefined;
  const branch = review ? { ...delivered, ...review, merged_into: review.merged_into, files: review.files, files_total: review.files_total, additions: review.additions, deletions: review.deletions } : delivered;
  const waiting = !!selected && (!review || query.isFetching || query.isError);
  const mergedTargets = [...new Set([...(delivered.merged_targets ?? []), ...(delivered.state === "merged" && delivered.merged_into ? [delivered.merged_into] : [])])];
  return {
    branch, selected, waiting, mergedTargets,
    failed: !!selected && !query.isFetching && (!review || query.isError),
    select: (target: string) => { if (target === selected) void query.refetch(); else setSelected(target); },
  };
}

export function BranchTargetMenu({ branch, selected, onSelect, disabled, label }: {
  branch: LocalBranchRowBranch;
  selected: string;
  onSelect: (target: string) => void;
  disabled: boolean;
  label?: string;
}) {
  const targets = branch.targets?.filter((name) => name !== branch.branch);
  if (!targets?.length || !branch.commit || branch.state === "missing") return null;
  return <TargetMenu targets={targets} selected={selected} onSelect={onSelect} disabled={disabled} label={label} />;
}

export function TargetMenu({ targets, selected, onSelect, disabled, label, ariaLabel }: {
  targets: string[];
  selected: string;
  onSelect: (target: string) => void;
  disabled: boolean;
  label?: string;
  ariaLabel?: string;
}) {
  const { t } = useT("projects");
  const name = ariaLabel || label || t(($) => $.resources.branch_select_target);
  return <DropdownMenu>
    <DropdownMenuTrigger render={<Button size="xs" variant="secondary" className="max-w-full" title={name} disabled={disabled} aria-label={name} />}>
      {label && <span className="min-w-0 truncate">{label}</span>}<ChevronDown className="size-3.5 shrink-0" />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="max-h-64 max-w-80 overflow-y-auto">
      {targets.map((target) => <DropdownMenuItem key={target} onClick={() => onSelect(target)}>
        <span className="flex-1 truncate font-mono" title={target}>{target}</span>
        {target === selected && <Check className="size-3.5 shrink-0" />}
      </DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}
