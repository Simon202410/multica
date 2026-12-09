import type { Metadata } from "next";
import { PrivacyPage } from "@/components/documents";
import { SiteShell } from "@/components/site-shell";
import { en } from "@/content/en";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  route: "privacy",
  locale: "en",
  title: "Privacy policy",
  description:
    "The privacy policy for the Multica iPhone app: what we collect, how we use it, who we share it with, and the choices you have.",
});

export default function Page() {
  return (
    <SiteShell copy={en}>
      <PrivacyPage copy={en} />
    </SiteShell>
  );
}
