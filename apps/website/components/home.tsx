import type { SiteCopy } from "@/content/types";
import { ActionLink, Container, TextLink, isExternal } from "./site-shell";

/** Landing page, shared by both locales; all wording lives in content/. */
export function HomePage({ copy }: { copy: SiteCopy }) {
  return (
    <main>
      <Hero copy={copy} />
      <Capabilities copy={copy} />
      <Continuity copy={copy} />
      <DataNote copy={copy} />
      <GetApp copy={copy} />
    </main>
  );
}

function Hero({ copy }: { copy: SiteCopy }) {
  const { hero } = copy.home;
  return (
    <section className="overflow-hidden">
      <Container className="grid items-center gap-14 pt-16 pb-20 md:pt-24 md:pb-28 lg:grid-cols-[minmax(0,1fr)_minmax(0,25rem)] lg:gap-20">
        <div className="site-rise">
          <h1 className="max-w-[18ch] text-display font-semibold text-balance">{hero.title}</h1>
          <p className="mt-5 max-w-[34rem] text-lead text-ink-soft text-pretty">{hero.lead}</p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <ActionLink href={hero.primary.href} size="lg">
              {hero.primary.label}
            </ActionLink>
            <ActionLink href={hero.secondary.href} tone="secondary" size="lg">
              {hero.secondary.label}
            </ActionLink>
          </div>
        </div>
        <figure className="site-rise site-rise-late mx-auto w-full max-w-[20rem] lg:mx-0">
          {/* A real capture of the app, not a mock-up: the shell at 750px wide
              covers a 300px column at more than 2x. */}
          <img
            src="/shots/chat.png"
            width={640}
            height={1138}
            alt={hero.shotAlt}
            className="w-full rounded-sheet border border-hairline shadow-[0_28px_60px_-32px_rgba(24,20,16,0.35)]"
          />
          <figcaption className="mt-3 text-caption text-ink-faint">{hero.shotCaption}</figcaption>
        </figure>
      </Container>
    </section>
  );
}

const CELLS = [
  "md:col-span-7 bg-brand-soft",
  "md:col-span-5 bg-card border-hairline",
  "md:col-span-5 bg-sunken",
  "md:col-span-7 bg-card border-hairline",
] as const;

function Capabilities({ copy }: { copy: SiteCopy }) {
  const { capabilities } = copy.home;
  return (
    <section id="app" className="scroll-mt-24 border-t border-hairline">
      <Container className="py-20 md:py-28">
        <h2 className="max-w-[22ch] text-heading font-semibold text-balance">{capabilities.title}</h2>
        <div className="mt-12 grid gap-4 md:grid-cols-12">
          {capabilities.items.map((item, index) => (
            <article
              key={item.title}
              className={`rounded-panel border border-transparent p-7 md:p-8 ${CELLS[index] ?? ""}`}
            >
              <h3 className="text-subhead font-medium text-ink">{item.title}</h3>
              <p className="mt-2 max-w-[34ch] text-small text-ink-soft">{item.body}</p>
            </article>
          ))}
        </div>
      </Container>
    </section>
  );
}

function Continuity({ copy }: { copy: SiteCopy }) {
  const { continuity } = copy.home;
  return (
    <section className="border-t border-hairline">
      <Container className="py-20 md:py-28">
        <h2 className="text-heading font-semibold text-balance">{continuity.title}</h2>
        <p className="mt-4 max-w-[46ch] text-lead text-ink-soft text-pretty">{continuity.lead}</p>
        <div className="mt-12 grid gap-10 border-t border-hairline pt-10 md:grid-cols-3 md:gap-12">
          {continuity.items.map((item) => (
            <div key={item.title}>
              <h3 className="text-subhead font-medium text-ink">{item.title}</h3>
              <p className="mt-2 max-w-[30ch] text-small text-ink-soft">{item.body}</p>
              {item.href ? (
                <p className="mt-3 text-small">
                  <TextLink href={item.href}>{isExternal(item.href) ? "multica.ai" : item.title}</TextLink>
                </p>
              ) : null}
            </div>
          ))}
        </div>
      </Container>
    </section>
  );
}

function DataNote({ copy }: { copy: SiteCopy }) {
  const { data } = copy.home;
  return (
    <section className="border-t border-hairline">
      <Container className="py-20 md:py-28">
        <div className="max-w-[44rem]">
          <h2 className="text-heading font-semibold text-balance">{data.title}</h2>
          <p className="mt-4 text-lead text-ink-soft text-pretty">{data.body}</p>
          <p className="mt-6 text-small">
            <TextLink href={data.link.href}>{data.link.label}</TextLink>
          </p>
        </div>
      </Container>
    </section>
  );
}

function GetApp({ copy }: { copy: SiteCopy }) {
  const { get } = copy.home;
  return (
    <section className="border-t border-hairline">
      <Container className="py-20 md:py-28">
        <div className="rounded-sheet border border-hairline bg-card p-7 md:p-12">
          <div className="grid gap-10 md:grid-cols-[minmax(0,1fr)_minmax(0,23rem)] md:gap-16">
            <div>
              <div className="flex items-center gap-4">
                <img
                  src="/app-icon.svg"
                  width={56}
                  height={56}
                  alt=""
                  aria-hidden
                  className="rounded-[0.85rem]"
                />
                <h2 className="text-heading font-semibold">{get.title}</h2>
              </div>
              <p className="mt-4 max-w-[38ch] text-body text-ink-soft">{get.body}</p>
            </div>
            <dl className="grid content-center gap-6">
              {get.rows.map((row) => (
                <div key={row.label}>
                  <dt className="text-caption text-ink-faint">{row.label}</dt>
                  <dd className="mt-1 text-small text-ink">
                    {row.href ? <TextLink href={row.href}>{row.value}</TextLink> : row.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </Container>
    </section>
  );
}
