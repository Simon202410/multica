import type { Metadata, Viewport } from "next";
import "../globals.css";
import { SITE_URL } from "@/lib/site";

const description =
  "Multica for iPhone opens the same workspace: answer the agent waiting on you, follow every run, start a chat from wherever you are.";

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

export default function EnglishLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
