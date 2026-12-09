import type { Metadata } from "next";
import { SITE_URL, alternatesFor } from "./site";

type Route = Parameters<typeof alternatesFor>[0];

/** Shared per-page metadata. Canonical and hreflang tags need a deployed origin. */
export function pageMetadata(input: {
  route: Route;
  locale: "zh" | "en";
  title?: string;
  description: string;
}): Metadata {
  const { route, locale, title, description } = input;
  return {
    ...(title ? { title } : {}),
    description,
    alternates: alternatesFor(route),
    ...(SITE_URL ? { metadataBase: new URL(SITE_URL) } : {}),
    openGraph: {
      title: title ?? "Multica for iPhone",
      description,
      type: "website",
      locale: locale === "zh" ? "zh_CN" : "en_US",
    },
    twitter: { card: "summary", title: title ?? "Multica for iPhone", description },
  };
}
