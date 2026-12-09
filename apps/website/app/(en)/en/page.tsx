import type { Metadata } from "next";
import { HomePage } from "@/components/home";
import { SiteShell } from "@/components/site-shell";
import { en } from "@/content/en";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  route: "home",
  locale: "en",
  description: en.home.hero.lead,
});

export default function Page() {
  return (
    <SiteShell copy={en}>
      <HomePage copy={en} />
    </SiteShell>
  );
}
