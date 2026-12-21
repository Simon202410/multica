"use client";

import { AppLink } from "../../navigation";
import { yieldsToTextMenu } from "../../common/point-menu";
import { useWorkspacePaths, issueRouteRef } from "@multica/core/paths";
import { IssueChip, useChipIssue } from "./issue-chip";
import { IssueHoverCard } from "./issue-hover-card";
import { useT } from "../../i18n";
import { useCurrentIssueRenderContext } from "../current-issue-render-context";
import {
  useIsIssuePeeked,
  useIssuePeekActions,
  useIssuePeekPreferPlainClick,
} from "../surface/peek-context";
import { useIssueLinkContext } from "../issue-link-context";
import {
  IssueContextMenuProvider,
  useOpenIssueContextMenu,
} from "../actions/issue-actions-context-menu";

/** Shift+Click with the primary button and no other modifier. */
function isPeekClick(event: React.MouseEvent) {
  return (
    event.button === 0 &&
    event.shiftKey &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey
  );
}

interface IssueMentionCardProps {
  issueId: string;
  /** Fallback text when issue is not in store (e.g. "MUL-7") */
  fallbackLabel?: string;
}

function CurrentIssueChipContent({ identifier }: { identifier: string }) {
  const { t } = useT("issues");

  return (
    <span className="font-medium text-muted-foreground shrink-0">
      <span>{t(($) => $.detail.current_issue)}</span>{" "}
      <span className="text-muted-foreground">·</span>{" "}
      <span translate="no">{identifier}</span>
    </span>
  );
}

/**
 * Navigable chip — wraps IssueChip in an AppLink pointing at the issue's
 * detail page. Hover/cursor affordance is layered onto the chip itself so
 * the visual target matches the clickable target.
 *
 * Plain clicks open a preview in chat and navigate elsewhere. Shift+Click
 * inside a peek host toggles
 * the mentioned issue in the side peek, the same gesture board cards and list
 * rows use; the peek grows out of the chip. Outside a host, Shift+Click keeps
 * AppLink's behavior. While its issue is the peeked one, the chip is marked,
 * so a conversation shows which of its mentions is open beside it.
 *
 * Hovering opens IssueHoverCard, which shows the detail the chip has no room
 * for; inside a peek host it also offers Preview, the same as Shift+Click. No `delay` is passed, so it opens on Base UI's default dwell. The same
 * `fallbackLabel` the chip degrades to names the card when the detail fetch
 * fails.
 *
 * Right-click opens the sidebar's issue menu at the cursor once the issue has
 * loaded. Its provider sits outside the hover card, so the open menu does not
 * count as hovering the chip.
 */
export function IssueMentionCard({ issueId, fallbackLabel }: IssueMentionCardProps) {
  return (
    <IssueContextMenuProvider variant="sidebar">
      <IssueHoverCard issueId={issueId} fallbackLabel={fallbackLabel}>
        <IssueMentionLink issueId={issueId} fallbackLabel={fallbackLabel} />
      </IssueHoverCard>
    </IssueContextMenuProvider>
  );
}

function isPlainPrimaryClick(event: React.MouseEvent) {
  return (
    event.button === 0 &&
    !event.shiftKey &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey
  );
}

function IssueMentionLink({ issueId, fallbackLabel }: IssueMentionCardProps) {
  const p = useWorkspacePaths();
  const currentIssue = useCurrentIssueRenderContext();
  const peek = useIssuePeekActions();
  const preferPlainClick = useIssuePeekPreferPlainClick();
  const peeked = useIsIssuePeeked(issueId);
  const issueLink = useIssueLinkContext();
  const issue = useChipIssue(issueId);
  const openMenu = useOpenIssueContextMenu();
  const currentIdentifier =
    currentIssue && issueId === currentIssue.id
      ? currentIssue.identifier
      : null;
  return (
    <AppLink
      href={p.issueDetail(issueRouteRef({ id: issueId, identifier: issue?.identifier }))}
      newTabTitle={fallbackLabel}
      className="issue-mention align-middle"
      data-peeked={peeked ? "" : undefined}
      onContextMenu={
        issue
          ? (event) => {
              // The innermost object's menu wins; a row around the mention
              // must not open its own as well. Selected text and an editor
              // keep their text menu.
              event.stopPropagation();
              if (!yieldsToTextMenu(event.target as Element)) openMenu(issue, event);
            }
          : undefined
      }
      onMouseDown={
        peek
          ? (event) => {
              // Keep the shift-click from extending the text selection.
              if (isPeekClick(event)) event.preventDefault();
            }
          : undefined
      }
      onClick={
        peek || issueLink
          ? (event) => {
              if (peek && preferPlainClick && isPlainPrimaryClick(event)) {
                event.preventDefault();
                peek.open(issueId, { origin: event.currentTarget.getBoundingClientRect() });
                return;
              }
              if (peek && isPeekClick(event)) {
                event.preventDefault();
                peek.toggle(issueId, { origin: event.currentTarget.getBoundingClientRect() });
                return;
              }
              if (
                issueLink &&
                event.button === 0 &&
                !event.metaKey &&
                !event.ctrlKey &&
                !event.shiftKey &&
                !event.altKey
              ) {
                event.preventDefault();
                issueLink.onOpenIssue(issueId);
              }
            }
          : undefined
      }
    >
      <IssueChip
        issueId={issueId}
        fallbackLabel={fallbackLabel}
        className={
          peeked
            ? "cursor-pointer border-brand/45 bg-brand/8 ring-3 ring-brand/12 transition-colors"
            : "cursor-pointer hover:bg-accent transition-colors"
        }
      >
        {currentIdentifier ? (
          <CurrentIssueChipContent identifier={currentIdentifier} />
        ) : undefined}
      </IssueChip>
    </AppLink>
  );
}
