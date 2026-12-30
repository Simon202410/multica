// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  appendAttachmentsToMarkdown,
  formatAttachmentMarkdown,
} from "./attachment-markdown";
import { preprocessMobileMarkdown } from "./markdown/preprocess";
import { standaloneAttachments } from "./attachment-dedup";

const IMG_ID = "01a2bbbd-052c-70bb-b4bd-1c4249b5d480";
const PDF_ID = "01a2bbbd-052c-70bb-b4bd-1c4249b5d481";

describe("formatAttachmentMarkdown", () => {
  it("formats image attachments as standard markdown images using durable markdownUrl", () => {
    expect(
      formatAttachmentMarkdown({
        id: IMG_ID,
        filename: "IMG_[1].jpg",
        mimeType: "image/jpeg",
        url: "https://signed.example/tmp",
        markdownUrl: `/api/attachments/${IMG_ID}/download`,
      }),
    ).toBe(`![IMG_\\[1\\].jpg](/api/attachments/${IMG_ID}/download)`);
  });

  it("formats non-image attachments as !file cards that round-trip through preprocessMobileMarkdown", () => {
    const md = formatAttachmentMarkdown({
      id: PDF_ID,
      filename: "需求(v2)[final].pdf",
      mimeType: "application/pdf",
      markdownUrl: `/api/attachments/${PDF_ID}/download`,
    });
    expect(md).toBe(
      `!file[需求\\(v2\\)\\[final\\].pdf](/api/attachments/${PDF_ID}/download)`,
    );
    expect(preprocessMobileMarkdown(md!)).toBe(
      `[📎 需求(v2)\\[final\\].pdf](/api/attachments/${PDF_ID}/download)`,
    );
  });
});

describe("appendAttachmentsToMarkdown", () => {
  it("produces non-empty markdown for attachment-only messages and comments", () => {
    const content = appendAttachmentsToMarkdown("", [
      {
        id: IMG_ID,
        filename: "photo.jpg",
        mimeType: "image/jpeg",
        markdownUrl: `/api/attachments/${IMG_ID}/download`,
      },
      {
        id: PDF_ID,
        filename: "spec.pdf",
        mimeType: "application/pdf",
        markdownUrl: `/api/attachments/${PDF_ID}/download`,
      },
    ]);
    expect(content).toBe(
      `![photo.jpg](/api/attachments/${IMG_ID}/download)\n!file[spec.pdf](/api/attachments/${PDF_ID}/download)`,
    );

    // Ensure standaloneAttachments deduplicates both items so nothing renders twice.
    const leftover = standaloneAttachments(
      [
        {
          id: IMG_ID,
          workspace_id: "ws-1",
          issue_id: null,
          comment_id: null,
          chat_session_id: null,
          chat_message_id: null,
          uploader_type: "member",
          uploader_id: "u-1",
          filename: "photo.jpg",
          url: `/api/attachments/${IMG_ID}/download`,
          download_url: `/api/attachments/${IMG_ID}/download`,
          markdown_url: `/api/attachments/${IMG_ID}/download`,
          content_type: "image/jpeg",
          size_bytes: 100,
          created_at: "",
        },
        {
          id: PDF_ID,
          workspace_id: "ws-1",
          issue_id: null,
          comment_id: null,
          chat_session_id: null,
          chat_message_id: null,
          uploader_type: "member",
          uploader_id: "u-1",
          filename: "spec.pdf",
          url: `/api/attachments/${PDF_ID}/download`,
          download_url: `/api/attachments/${PDF_ID}/download`,
          markdown_url: `/api/attachments/${PDF_ID}/download`,
          content_type: "application/pdf",
          size_bytes: 200,
          created_at: "",
        },
      ],
      content,
    );
    expect(leftover).toEqual([]);
  });

  it("appends attachments below existing text and skips already-referenced ones", () => {
    const existing = `See attached\n\n![photo.jpg](/api/attachments/${IMG_ID}/download)`;
    const content = appendAttachmentsToMarkdown(existing, [
      {
        id: IMG_ID,
        filename: "photo.jpg",
        mimeType: "image/jpeg",
        markdownUrl: `/api/attachments/${IMG_ID}/download`,
      },
      {
        id: PDF_ID,
        filename: "spec.pdf",
        mimeType: "application/pdf",
        markdownUrl: `/api/attachments/${PDF_ID}/download`,
      },
    ]);
    expect(content).toBe(
      `${existing}\n\n!file[spec.pdf](/api/attachments/${PDF_ID}/download)`,
    );
  });
});
