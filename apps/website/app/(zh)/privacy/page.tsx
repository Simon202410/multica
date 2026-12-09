import type { Metadata } from "next";
import { PrivacyPage } from "@/components/documents";
import { SiteShell } from "@/components/site-shell";
import { zh } from "@/content/zh";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  route: "privacy",
  locale: "zh",
  title: "隐私政策",
  description: "Multica for iPhone 的隐私政策：我们收集什么，怎么使用，与谁共享，以及你在数据上的选择。",
});

export default function Page() {
  return (
    <SiteShell copy={zh}>
      <PrivacyPage copy={zh} />
    </SiteShell>
  );
}
