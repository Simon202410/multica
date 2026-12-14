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
