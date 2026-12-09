/**
 * Site-wide constants. `NEXT_PUBLIC_SITE_URL` is read at build time (the site
 * is a static export): set it to the deployed origin to emit canonical and
 * hreflang links. Without it those tags are skipped rather than point at a
 * guessed domain.
 */
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, "") ?? null;

export const LINKS = {
  web: "https://multica.ai",
  docs: "https://multica.ai/docs",
  mobileDocs: "https://multica.ai/docs/mobile-app",
  github: "https://github.com/multica-ai/multica",
  mobileReadme: "https://github.com/multica-ai/multica/blob/main/apps/mobile/README.md",
  licensing: "https://multica.ai/licensing",
  email: "support@multica.ai",
} as const;

export function mailto(): string {
  return `mailto:${LINKS.email}`;
}

export type BaseMeta = {
  title: string;
  description: string;
};

/** Path of a page in each locale, so alternates stay in one place. */
export const ROUTES = {
  home: { zh: "/", en: "/en/" },
  privacy: { zh: "/privacy/", en: "/en/privacy/" },
  support: { zh: "/support/", en: "/en/support/" },
} as const;

export function alternatesFor(route: keyof typeof ROUTES) {
  if (!SITE_URL) return undefined;
  return {
    canonical: `${SITE_URL}${ROUTES[route].zh}`,
    languages: {
      "zh-Hans": `${SITE_URL}${ROUTES[route].zh}`,
      en: `${SITE_URL}${ROUTES[route].en}`,
      "x-default": `${SITE_URL}${ROUTES[route].zh}`,
    },
  };
}
