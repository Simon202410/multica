# Multica app site

The official site for the Multica iPhone app: a short introduction, the privacy
policy the App Store listing points at, and a support page.

It is a standalone Next.js app with `output: "export"`: the build writes plain
files to `out/`, so any static host or CDN can serve it without a Node process.
It does not import `@multica/ui`, `@multica/views`, or `@multica/core`; it only
shares the brand geometry, which is generated (see below).

## Commands

```sh
pnpm --filter @multica/site dev        # http://localhost:4100
pnpm --filter @multica/site build      # static export to apps/website/out
pnpm --filter @multica/site typecheck
```

## Pages

| Path | Content |
| --- | --- |
| `/` | Chinese landing page |
| `/en/` | English landing page |
| `/privacy/`, `/en/privacy/` | Privacy policy (English is authoritative) |
| `/support/`, `/en/support/` | Support channels and FAQ |

Two root layouts under `app/(zh)/` and `app/(en)/` exist because `<html lang>`
differs per locale. All wording lives in `content/zh.ts` and `content/en.ts`;
the components in `components/` only lay it out.

## Deploying

Set `NEXT_PUBLIC_SITE_URL` to the deployed origin at build time. It is only used
to emit canonical and `hreflang` links; without it those tags are skipped rather
than point at a guessed domain. Serve `out/` with trailing slashes enabled
(`/privacy/` resolves to `out/privacy/index.html`).

`wrangler.jsonc` publishes `out/` as static assets, so the Cloudflare deploy
command is the plain `npx wrangler deploy` after `pnpm --filter @multica/site
build`. Keep that file: without it wrangler runs Next.js auto-configuration,
which installs with npm and fails on this workspace's `catalog:` versions. Its
`name` must stay equal to the Worker the Cloudflare project deploys to.

Cloudflare build settings for the site:

| Setting | Value |
| --- | --- |
| Build command | `pnpm run build` (run in `apps/website`) |
| Deploy command | `npx wrangler deploy` |
| Output | `out/` — uploaded by `wrangler.jsonc`, not by the build's output directory setting |

## Brand assets and screenshots

- `components/brand/wordmark.tsx`, `app/icon.svg`, and `public/app-icon.svg` are
  generated from `packages/ui/lib/multica-brand.ts` by
  `node scripts/brand/sync.mjs`. Do not edit them by hand; CI fails when they
  drift.
- `public/shots/chat.png` is a real capture of the app (750x1334, taken in the
  iOS simulator with a signed-in workspace), not a mock-up. Recapture it after a
  visual redesign of the screens it shows.
