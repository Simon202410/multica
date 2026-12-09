import type { Metadata } from "next";
import { HomePage } from "@/components/home";
import { SiteShell } from "@/components/site-shell";
import { zh } from "@/content/zh";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  route: "home",
  locale: "zh",
  description: zh.home.hero.lead,
});

export default function Page() {
  return (
    <SiteShell copy={zh}>
      <HomePage copy={zh} />
    </SiteShell>
  );
}
