import type { Metadata } from "next";
import { SupportPage } from "@/components/documents";
import { SiteShell } from "@/components/site-shell";
import { zh } from "@/content/zh";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  route: "support",
  locale: "zh",
  title: "支持",
  description: "iPhone 应用的支持入口：邮件、文档、问题反馈，以及常见问题。",
});

export default function Page() {
  return (
    <SiteShell copy={zh}>
      <SupportPage copy={zh} />
    </SiteShell>
  );
}
