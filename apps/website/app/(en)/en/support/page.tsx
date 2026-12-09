import type { Metadata } from "next";
import { SupportPage } from "@/components/documents";
import { SiteShell } from "@/components/site-shell";
import { en } from "@/content/en";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  route: "support",
  locale: "en",
  title: "Support",
  description: "Support for the Multica iPhone app: email, docs, issue tracker, and common questions.",
});

export default function Page() {
  return (
    <SiteShell copy={en}>
      <SupportPage copy={en} />
    </SiteShell>
  );
}
