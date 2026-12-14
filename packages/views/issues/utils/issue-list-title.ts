export const ISSUE_IDENTIFIER_GROUP_CLASS =
  "inline-flex shrink-0 items-center gap-0.5 rounded-md bg-muted px-0.5 py-0.5";

export const ISSUE_IDENTIFIER_TEXT_CLASS =
  "text-micro font-medium leading-none tabular-nums text-muted-foreground";

export const ISSUE_IDENTIFIER_BADGE_CLASS = `${ISSUE_IDENTIFIER_GROUP_CLASS} ${ISSUE_IDENTIFIER_TEXT_CLASS}`;

function hasIdentifierPrefix(identifier: string, title: string): boolean {
  const titlePrefix = title.slice(0, identifier.length);
  const nextCharacter = title[identifier.length];
  return (
    titlePrefix.localeCompare(identifier, undefined, { sensitivity: "accent" }) === 0 &&
    (nextCharacter === undefined || !/[A-Za-z0-9_]/.test(nextCharacter))
  );
}

/**
 * Return the title portion after the identifier, ready to render beside an
 * identifier badge. Separators commonly used in imported titles are removed.
 */
export function issueListTitleText(
  identifier: string | null | undefined,
  title: string | null | undefined,
): string {
  const normalizedIdentifier = identifier?.trim() ?? "";
  const normalizedTitle = title?.trim() ?? "";
  if (!normalizedIdentifier || !normalizedTitle) return normalizedTitle;
  if (!hasIdentifierPrefix(normalizedIdentifier, normalizedTitle)) return normalizedTitle;

  return normalizedTitle
    .slice(normalizedIdentifier.length)
    .replace(/^[\s:：\-–—|·/]+/, "")
    .trimStart();
}

/**
 * Prefix an issue title with its human-readable identifier for compact issue
 * lists. The server title is user content, so tolerate titles that already
 * carry the identifier without rendering it twice.
 */
export function formatIssueListTitle(
  identifier: string | null | undefined,
  title: string | null | undefined,
): string {
  const normalizedIdentifier = identifier?.trim() ?? "";
  const normalizedTitle = title?.trim() ?? "";
  if (!normalizedIdentifier || !normalizedTitle) {
    return normalizedTitle || normalizedIdentifier;
  }

  const titlePrefix = normalizedTitle.slice(0, normalizedIdentifier.length);
  const nextCharacter = normalizedTitle[normalizedIdentifier.length];
  const hasIdentifierPrefix =
    titlePrefix.localeCompare(normalizedIdentifier, undefined, { sensitivity: "accent" }) === 0 &&
    (nextCharacter === undefined || !/[A-Za-z0-9_]/.test(nextCharacter));

  return hasIdentifierPrefix
    ? normalizedTitle
    : `${normalizedIdentifier} ${normalizedTitle}`;
}
