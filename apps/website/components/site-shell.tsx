import Link from "next/link";
import type { ReactNode } from "react";
import type { Link as CopyLink, SiteCopy } from "@/content/types";
import { Wordmark } from "./brand/wordmark";

/** True for anything that leaves the site, so callers can add the affordances. */
export function isExternal(href: string) {
  return href.startsWith("http") || href.startsWith("mailto:");
}

export function Container({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`mx-auto w-full max-w-[1180px] px-6 ${className}`}>{children}</div>;
}

/** The one link style on the page, at three sizes of emphasis. */
export function ActionLink({
  href,
  children,
  tone = "primary",
  size = "md",
}: {
  href: string;
  children: ReactNode;
  tone?: "primary" | "secondary";
  size?: "md" | "lg";
}) {
  const base =
    "inline-flex items-center justify-center rounded-control font-medium transition-[background-color,border-color,transform] duration-200 active:translate-y-px";
  const sizing = size === "lg" ? "h-12 px-6 text-body" : "h-10 px-4 text-small";
  const tones =
    tone === "primary"
      ? "bg-ink text-paper hover:bg-ink/90"
      : "border border-hairline bg-card text-ink hover:border-ink/25 hover:bg-sunken";
  return (
    <Link href={href} className={`${base} ${sizing} ${tones}`}>
      {children}
    </Link>
  );
}

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  const external = isExternal(href);
  const className =
    "inline-flex items-center gap-1 text-brand-ink underline decoration-brand/35 underline-offset-4 transition-colors hover:decoration-brand";
  if (external) {
    return (
      <a href={href} className={className} rel="noreferrer">
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={className}>
      {children}
    </Link>
  );
}

function NavLink({ link }: { link: CopyLink }) {
  if (isExternal(link.href)) {
    return (
      <a href={link.href} className="text-small text-ink-soft transition-colors hover:text-ink">
        {link.label}
      </a>
    );
  }
  return (
    <Link href={link.href} className="text-small text-ink-soft transition-colors hover:text-ink">
      {link.label}
    </Link>
  );
}

export function SiteHeader({ copy }: { copy: SiteCopy }) {
  return (
    <header className="sticky top-0 z-40 border-b border-hairline bg-paper/85 backdrop-blur-md">
      <Container className="flex h-16 items-center justify-between gap-6">
        <Link href={copy.locale === "zh" ? "/" : "/en/"} className="text-ink" aria-label="Multica">
          <Wordmark height={20} />
        </Link>
        <div className="flex items-center gap-5 sm:gap-7">
          <nav className="hidden items-center gap-6 sm:flex" aria-label={copy.locale === "zh" ? "站点导航" : "Site"}>
            <NavLink link={copy.nav.home} />
            <NavLink link={copy.nav.privacy} />
            <NavLink link={copy.nav.support} />
          </nav>
          <div className="flex items-center gap-4 sm:hidden">
            <NavLink link={copy.nav.privacy} />
            <NavLink link={copy.nav.support} />
          </div>
          <Link
            href={copy.switchLocale.href}
            hrefLang={copy.locale === "zh" ? "en" : "zh-Hans"}
            className="rounded-control border border-hairline px-2.5 py-1 text-small text-ink-soft transition-colors hover:border-ink/25 hover:text-ink"
          >
            {copy.switchLocale.label}
          </Link>
        </div>
      </Container>
    </header>
  );
}

export function SiteFooter({ copy }: { copy: SiteCopy }) {
  return (
    <footer className="border-t border-hairline bg-card">
      <Container className="py-14">
        <div className="grid gap-10 md:grid-cols-[minmax(0,1fr)_repeat(3,minmax(0,9rem))] md:gap-8">
          <div>
            <Link href={copy.locale === "zh" ? "/" : "/en/"} className="text-ink" aria-label="Multica">
              <Wordmark height={18} />
            </Link>
            <p className="mt-3 max-w-[22ch] text-small text-ink-soft">{copy.footer.tagline}</p>
          </div>
          {copy.footer.columns.map((column) => (
            <div key={column.title}>
              <p className="text-small font-medium text-ink">{column.title}</p>
              <ul className="mt-3 grid gap-2">
                {column.links.map((link) => (
                  <li key={link.href}>
                    <NavLink link={link} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="mt-12 border-t border-hairline pt-6 text-caption text-ink-faint">{copy.footer.legal}</p>
      </Container>
    </footer>
  );
}

export function SiteShell({ copy, children }: { copy: SiteCopy; children: ReactNode }) {
  return (
    <div className="flex min-h-[100dvh] flex-col">
      <SiteHeader copy={copy} />
      <div className="flex-1">{children}</div>
      <SiteFooter copy={copy} />
    </div>
  );
}
