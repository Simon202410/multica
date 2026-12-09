import type { Metadata, Viewport } from "next";
import "../globals.css";
import { SITE_URL } from "@/lib/site";

const description =
  "Multica for iPhone 打开同一个工作区：回复在等你的智能体，跟进每一次运行，随手开一段新的对话。";

export const metadata: Metadata = {
  ...(SITE_URL ? { metadataBase: new URL(SITE_URL) } : {}),
  title: {
    default: "Multica for iPhone",
    template: "%s · Multica for iPhone",
  },
  description,
  applicationName: "Multica",
  formatDetection: { telephone: false, email: false },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "hsl(40 22% 97.5%)" },
    { media: "(prefers-color-scheme: dark)", color: "hsl(30 5% 7%)" },
  ],
};

export default function ChineseLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-Hans">
      <body>{children}</body>
    </html>
  );
}
