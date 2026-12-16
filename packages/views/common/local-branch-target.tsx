"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  branchPinScopeKey,
  partitionTargetBranches,
  useBranchPinStore,
} from "@multica/core/projects/branch-pin-store";
import { Check, ChevronDown, GitBranch, Pin, PinOff } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { cn } from "@multica/ui/lib/utils";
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

export function BranchTargetMenu({ branch, selected, onSelect, disabled, label, scopeKey }: {
  branch: LocalBranchRowBranch;
  selected: string;
  onSelect: (target: string) => void;
  disabled: boolean;
  label?: string;
  scopeKey?: string;
}) {
  const targets = branch.targets?.filter((name) => name !== branch.branch);
  if (!targets?.length || !branch.commit || branch.state === "missing") return null;
  return (
    <TargetMenu
      targets={targets}
      selected={selected}
      onSelect={onSelect}
      disabled={disabled}
      label={label}
      scopeKey={scopeKey}
    />
  );
}

export function TargetMenu({ targets, selected, onSelect, disabled, label, ariaLabel, scopeKey }: {
  targets: string[];
  selected: string;
  onSelect: (target: string) => void;
  disabled: boolean;
  label?: string;
  ariaLabel?: string;
  scopeKey?: string;
}) {
  const { t } = useT("projects");
  const [open, setOpen] = useState(false);
  const key = branchPinScopeKey(scopeKey);
  const pinPrefs = useBranchPinStore((state) => state.byScope[key]);
  const togglePin = useBranchPinStore((state) => state.togglePin);
  const { pinned, others } = useMemo(
    () => partitionTargetBranches(targets, pinPrefs),
    [targets, pinPrefs],
  );
  const name = ariaLabel || label || t(($) => $.resources.branch_select_target);
  const pinBranchLabel = t(($) => $.resources.branch_pin);
  const unpinBranchLabel = t(($) => $.resources.branch_unpin);

  const renderBranchRow = (target: string, isPinned: boolean) => {
    const isSelected = target === selected;
    const pinActionLabel = isPinned ? unpinBranchLabel : pinBranchLabel;
    return (
      <div
        key={target}
        className={cn(
          "group/branch-option flex items-center gap-0.5 rounded-menu-item pr-1 transition-colors hover:bg-menu-item-hover focus-within:bg-menu-item-hover",
          isSelected && "bg-surface-selected/60",
        )}
      >
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onSelect(target);
            setOpen(false);
          }}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-menu-item px-2 py-1 text-left text-caption text-popover-foreground outline-none focus-visible:outline-2 focus-visible:outline-ring"
        >
          <GitBranch
            aria-hidden="true"
            className={cn("size-3 shrink-0", isSelected ? "text-foreground" : "text-muted-foreground")}
          />
          <span
            className={cn("min-w-0 flex-1 truncate font-mono", isSelected && "font-medium")}
            title={target}
          >
            {target}
          </span>
          {isSelected && <Check aria-hidden="true" className="size-3 shrink-0 text-foreground" />}
        </button>
        <button
          type="button"
          aria-label={pinActionLabel}
          aria-pressed={isPinned}
          title={pinActionLabel}
          onClick={() => togglePin(scopeKey, target)}
          className={cn(
            "group/pin-btn flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring",
            isPinned
              ? "opacity-65 group-hover/branch-option:opacity-100"
              : "opacity-0 group-hover/branch-option:opacity-100 group-focus-within/branch-option:opacity-100",
          )}
        >
          {isPinned ? (
            <>
              <Pin aria-hidden="true" className="size-3 group-hover/pin-btn:hidden" />
              <PinOff aria-hidden="true" className="hidden size-3 group-hover/pin-btn:block" />
            </>
          ) : (
            <Pin aria-hidden="true" className="size-3" />
          )}
        </button>
      </div>
    );
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            size="xs"
            variant="secondary"
            className="max-w-full"
            title={name}
            disabled={disabled}
            aria-label={name}
          />
        }
      >
        {label && (
          <>
            <GitBranch aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
            <span className="min-w-0 truncate">{label}</span>
          </>
        )}
        <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        onClick={(event) => event.stopPropagation()}
        className="w-64 max-w-80 gap-0 rounded-menu p-0"
      >
        <div className="flex items-center gap-1.5 border-b border-border/60 px-2.5 py-1.5 text-micro font-medium text-muted-foreground">
          <GitBranch aria-hidden="true" className="size-3 shrink-0" />
          <span className="truncate">{t(($) => $.resources.branch_choose_target)}</span>
        </div>
        <div role="menu" aria-label={name} className="max-h-64 overflow-y-auto p-1">
          {pinned.map((target) => renderBranchRow(target, true))}
          {pinned.length > 0 && others.length > 0 && (
            <div role="separator" className="my-1 h-px bg-border/70" />
          )}
          {others.map((target) => renderBranchRow(target, false))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
