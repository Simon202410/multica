import type { NextConfig } from "next";

/**
 * Official site for the Multica iOS app. Static export on purpose: the whole
 * site is four prerendered pages plus a privacy policy, so it can be served
 * from any file host or CDN without a Node process behind it.
 */
const config: NextConfig = {
  reactStrictMode: true,
  // Otherwise `next dev` writes a generic apps/website/AGENTS.md; agent guidance
  // lives in the root AGENTS.md.
  agentRules: false,
  output: "export",
  // Static hosts resolve /privacy to /privacy/index.html.
  trailingSlash: true,
  images: { unoptimized: true },
};

export default config;
