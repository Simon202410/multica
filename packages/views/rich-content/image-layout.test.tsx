import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Attachment } from "@multica/core/types";
import { configStore } from "@multica/core/config";
import { useIssueImageLayoutStore } from "@multica/core/issues/stores/issue-image-layout-store";

vi.mock("../issues/hooks", () => ({
  useResolveIssueIdentifier: () => null,
}));

vi.mock("../i18n", async () => {
  const editor = (await import("../locales/en/editor.json")).default;
  return {
    useT: () => ({
      t: (select: (bundle: typeof editor) => string, params?: Record<string, string | number>) => {
        const value = select(editor);
        return params
          ? value.replace(/\{\{(\w+)\}\}/g, (_, key: string) => String(params[key]))
          : value;
      },
    }),
    useTimeAgo: () => "just now",
  };
});

vi.mock("@multica/core/api", () => ({
  api: { getBaseUrl: () => "", getAttachmentTextContent: vi.fn() },
  PreviewTooLargeError: class extends Error {},
  PreviewUnsupportedError: class extends Error {},
}));

vi.mock("@multica/core/paths", () => ({
  useWorkspacePaths: () => ({
    issueDetail: (id: string) => `/acme/issues/${id}`,
    projectDetail: (id: string) => `/acme/projects/${id}`,
  }),
  useWorkspaceSlug: () => "acme",
}));

vi.mock("../navigation", () => ({
  useNavigation: () => ({ push: vi.fn(), openInNewTab: vi.fn(), getShareableUrl: (p: string) => p }),
  useOptionalNavigation: () => ({ push: vi.fn(), openInNewTab: vi.fn() }),
  resolveClickIntent: () => "push",
  useAppOrigin: () => null,
  AppLink: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock("../issues/components/issue-mention-card", () => ({
  IssueMentionCard: ({ issueId }: { issueId: string }) => <span>{issueId}</span>,
}));

vi.mock("../projects/components/project-chip", () => ({
  ProjectChip: ({ projectId }: { projectId: string }) => <span>{projectId}</span>,
}));

vi.mock("../editor/link-hover-card", () => ({
  useLinkHover: () => ({}),
  LinkHoverCard: () => null,
}));

vi.mock("../editor/use-download-attachment", () => ({
  useDownloadAttachment: () => vi.fn(),
}));

import { RichContent } from "./rich-content";
import { ImageLayoutProvider } from "../editor/image-layout-context";
import { AttachmentList } from "../issues/components/comment-card";

function makeImageAttachment(id: string, filename: string): Attachment {
  return {
    id,
    workspace_id: "ws",
    issue_id: null,
    comment_id: null,
    chat_session_id: null,
    chat_message_id: null,
    uploader_type: "member",
    uploader_id: "u",
    filename,
    content_type: "image/png",
    size_bytes: 1024,
    url: `https://cdn.example/${filename}`,
    download_url: `https://cdn.example/${filename}`,
    markdown_url: `/api/attachments/${id}/download`,
    created_at: "2026-12-23T00:00:00Z",
  };
}

function renderWithQuery(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  configStore.setState({ cdnDomain: "", cdnSigned: false });
  useIssueImageLayoutStore.setState({ layout: "list" });
});

describe("Global image layout across RichContent and AttachmentList", () => {
  it("toggles between list and grid across chat messages and standalone attachment lists", () => {
    const standalone = [
      makeImageAttachment("11111111-1111-4111-8111-111111111111", "invoice-1.png"),
      makeImageAttachment("22222222-2222-4222-8222-222222222222", "invoice-2.png"),
    ];
    const { container } = renderWithQuery(
      <div>
        <RichContent
          content={"Reference examples\n\n![one](/one.png)\n\n![two](/two.png)"}
          density="compact"
          phase="settled"
        />
        <AttachmentList attachments={standalone} content="" />
      </div>,
    );

    const richRoot = container.querySelector("[data-rich-content]");
    const attachmentListRoot = container.querySelector("[data-comment-image-list]");
    expect(richRoot).toHaveAttribute("data-image-layout", "list");
    expect(attachmentListRoot).toHaveAttribute("data-image-layout", "list");

    // Hovering an image inside RichContent reveals the layout toggle on the toolbar.
    const firstFigure = richRoot!.querySelector(".image-figure")!;
    fireEvent.pointerEnter(firstFigure);
    const gridButtons = screen.getAllByRole("button", { name: "Show images as a grid" });
    expect(gridButtons.length).toBeGreaterThanOrEqual(4);

    fireEvent.click(gridButtons[0]!);
    expect(useIssueImageLayoutStore.getState().layout).toBe("grid");
    expect(richRoot).toHaveAttribute("data-image-layout", "grid");
    expect(attachmentListRoot).toHaveAttribute("data-image-layout", "grid");

    // Toggling back from a standalone AttachmentList image updates both surfaces.
    const standaloneToggle = attachmentListRoot!.querySelector(
      'button[aria-label="Show images as a list"]',
    );
    expect(standaloneToggle).not.toBeNull();
    fireEvent.click(standaloneToggle!);
    expect(useIssueImageLayoutStore.getState().layout).toBe("list");
    expect(richRoot).toHaveAttribute("data-image-layout", "list");
    expect(attachmentListRoot).toHaveAttribute("data-image-layout", "list");
  });

  it("marks image-only paragraphs and breaks strictly between adjacent images", () => {
    const { container } = renderWithQuery(
      <RichContent
        content={[
          "Text paragraph",
          "![a](/a.png)",
          "![b](/b.png)",
          "Lead text\n![c](/c.png)\n![d](/d.png)",
          "![e](/e.png)\nInline note ![f](/f.png)",
        ].join("\n\n")}
        density="compact"
      />,
    );

    const paragraphs = [...container.querySelectorAll("[data-rich-content] > p")];
    expect(paragraphs).toHaveLength(5);

    // Pure text paragraph
    expect(paragraphs[0]).not.toHaveAttribute("data-image-only");
    // Image-only paragraphs
    expect(paragraphs[1]).toHaveAttribute("data-image-only", "");
    expect(paragraphs[2]).toHaveAttribute("data-image-only", "");

    // Mixed text + single-newline images: paragraph stays block, only the break between c and d is marked
    expect(paragraphs[3]).not.toHaveAttribute("data-image-only");
    const mixedBreaks = [...paragraphs[3]!.querySelectorAll("br")];
    expect(mixedBreaks).toHaveLength(2);
    expect(mixedBreaks[0]).not.toHaveAttribute("data-image-break");
    expect(mixedBreaks[1]).toHaveAttribute("data-image-break", "");

    // Text between images must keep its line break
    expect(paragraphs[4]).not.toHaveAttribute("data-image-only");
    const noteBreaks = [...paragraphs[4]!.querySelectorAll("br")];
    expect(noteBreaks).toHaveLength(1);
    expect(noteBreaks[0]).not.toHaveAttribute("data-image-break");
  });

  it("respects an ancestor ImageLayoutProvider opting out", () => {
    useIssueImageLayoutStore.setState({ layout: "grid" });
    const { container } = renderWithQuery(
      <ImageLayoutProvider enabled={false}>
        <RichContent content={"![a](/a.png)\n\n![b](/b.png)"} />
      </ImageLayoutProvider>,
    );

    const richRoot = container.querySelector("[data-rich-content]");
    expect(richRoot).not.toHaveAttribute("data-image-layout");
    expect(screen.queryByRole("button", { name: "Show images as a list" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Show images as a grid" })).toBeNull();
  });
});
