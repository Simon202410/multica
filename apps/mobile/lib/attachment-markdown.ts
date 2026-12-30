/**
 * Pure Markdown serialization for uploaded mobile attachments.
 *
 * Mirrors the web/desktop rich editor format (`packages/views/editor/extensions/
 * file-upload.ts`, `packages/ui/markdown/file-cards.ts`, and
 * `apps/mobile/lib/markdown/preprocess.ts`):
 *   - Images: `![filename](url)`
 *   - Other files: `!file[filename](url)` on its own line
 *
 * Including these durable references in `content` alongside `attachment_ids`
 * ensures:
 *   1. Attachment-only comments and chat messages satisfy the server's
 *      non-empty `content` requirement across all server versions.
 *   2. Running agents receive explicit attachment URLs in their input prompt
 *      (including steered follow-ups).
 *   3. Web, desktop, and mobile all render images inline (with lightbox) and
 *      files as downloadable cards, while `standaloneAttachments` deduplicates
 *      them so nothing appears twice.
 */
import {
  attachmentDownloadPath,
  contentReferencesAttachment,
} from "@multica/core/types";

export interface AttachmentMarkdownInput {
  id?: string;
  filename: string;
  mimeType: string;
  url?: string;
  downloadUrl?: string;
  markdownUrl?: string;
}

/** Escape characters that terminate or corrupt a `!file[label](url)` card. */
export function escapeFileCardLabel(filename: string): string {
  return filename
    .replace(/[\r\n]+/g, " ")
    .trim()
    .replace(/([\\[\]()])/g, "\\$1");
}

/** Escape characters that break standard markdown image alt text. */
export function escapeImageAlt(filename: string): string {
  return filename
    .replace(/[\r\n]+/g, " ")
    .trim()
    .replace(/([\\[\]])/g, "\\$1");
}

/**
 * Pick the durable markdown URL for a completed attachment, preferring the
 * server's `markdown_url` / stable `/api/attachments/<id>/download` path over
 * short-lived signed links.
 */
export function resolveAttachmentMarkdownUrl(
  attachment: AttachmentMarkdownInput,
): string {
  if (attachment.markdownUrl) return attachment.markdownUrl;
  if (attachment.url) return attachment.url;
  if (attachment.id) return attachmentDownloadPath(attachment.id);
  return attachment.downloadUrl ?? "";
}

export function formatAttachmentMarkdown(
  attachment: AttachmentMarkdownInput,
): string | null {
  const url = resolveAttachmentMarkdownUrl(attachment).trim();
  if (!url) return null;
  const label = attachment.filename || "attachment";
  const isImage = attachment.mimeType.toLowerCase().startsWith("image/");
  if (isImage) {
    const dest = /[\s()]/.test(url) ? `<${url.replace(/[\\<>]/g, "\\$&")}>` : url;
    return `![${escapeImageAlt(label)}](${dest})`;
  }
  return `!file[${escapeFileCardLabel(label)}](${url})`;
}

/**
 * Append Markdown lines for completed attachments not already referenced in
 * `baseText`. Returns `baseText` unchanged when there are no new attachments.
 */
export function appendAttachmentsToMarkdown(
  baseText: string,
  attachments: readonly AttachmentMarkdownInput[],
): string {
  const lines: string[] = [];
  for (const att of attachments) {
    if (
      att.id &&
      contentReferencesAttachment(baseText, {
        id: att.id,
        url: att.url ?? "",
        download_url: att.downloadUrl ?? "",
        markdown_url: att.markdownUrl ?? "",
      })
    ) {
      continue;
    }
    const md = formatAttachmentMarkdown(att);
    if (md) lines.push(md);
  }
  if (lines.length === 0) return baseText;

  const trimmed = baseText.trimEnd();
  const block = lines.join("\n");
  return trimmed.length > 0 ? `${trimmed}\n\n${block}` : block;
}
