import Link from "next/link";
import type { SiteCopy, TextBlock } from "@/content/types";
import { Container, TextLink, isExternal } from "./site-shell";

function Blocks({ blocks }: { blocks: TextBlock[] }) {
  return (
    <>
      {blocks.map((block, index) =>
        block.type === "p" ? (
          <p key={index}>{block.text}</p>
        ) : (
          <ul key={index}>
            {block.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ),
      )}
    </>
  );
}

export function PrivacyPage({ copy }: { copy: SiteCopy }) {
  const { privacy } = copy;
  return (
    <main>
      <Container className="py-16 md:py-24">
        <div className="grid gap-12 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] lg:gap-20">
          <aside className="self-start lg:sticky lg:top-24">
            <h1 className="text-heading font-semibold">{privacy.title}</h1>
            <p className="mt-2 text-small text-ink-faint">{privacy.updated}</p>
            <nav className="mt-8 hidden lg:block" aria-label={copy.locale === "zh" ? "本页目录" : "On this page"}>
              <ul className="grid gap-2">
                {privacy.sections.map((section, index) => (
                  <li key={section.heading}>
                    <a
                      href={`#section-${index + 1}`}
                      className="text-small text-ink-faint transition-colors hover:text-ink"
                    >
                      {section.heading}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          </aside>
          <div className="site-prose min-w-0">
            {privacy.intro.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
            {privacy.sections.map((section, index) => (
              <section key={section.heading} id={`section-${index + 1}`} className="scroll-mt-24 pt-8">
                <h2 className="text-subhead font-medium text-ink">{section.heading}</h2>
                <Blocks blocks={section.blocks} />
              </section>
            ))}
            <p className="pt-8 text-small text-ink-faint">
              <Link href={copy.locale === "zh" ? "/" : "/en/"} className="transition-colors hover:text-ink">
                {copy.locale === "zh" ? "回到概览" : "Back to overview"}
              </Link>
            </p>
          </div>
        </div>
      </Container>
    </main>
  );
}

export function SupportPage({ copy }: { copy: SiteCopy }) {
  const { support } = copy;
  return (
    <main>
      <Container className="py-16 md:py-24">
        <h1 className="text-heading font-semibold">{support.title}</h1>
        <p className="mt-3 max-w-[40ch] text-lead text-ink-soft text-pretty">{support.lead}</p>

        <ul className="mt-10 grid gap-8 md:grid-cols-3 md:gap-10">
          {support.channels.map((channel) => (
            <li key={channel.label}>
              <p className="text-caption text-ink-faint">{channel.label}</p>
              <p className="mt-1 text-small">
                {isExternal(channel.href) ? (
                  <a
                    href={channel.href}
                    className="text-brand-ink underline decoration-brand/35 underline-offset-4 transition-colors hover:decoration-brand"
                    rel="noreferrer"
                  >
                    {channel.value}
                  </a>
                ) : (
                  <TextLink href={channel.href}>{channel.value}</TextLink>
                )}
              </p>
            </li>
          ))}
        </ul>

        <section className="mt-16 border-t border-hairline pt-10">
          <h2 className="text-heading font-semibold">{support.faqTitle}</h2>
          <dl className="mt-8 grid gap-8 md:grid-cols-2 md:gap-x-16 md:gap-y-10">
            {support.faq.map((entry) => (
              <div key={entry.question}>
                <dt className="text-subhead font-medium text-ink">{entry.question}</dt>
                <dd className="mt-2 max-w-[46ch] text-small text-ink-soft">{entry.answer}</dd>
              </div>
            ))}
          </dl>
        </section>
      </Container>
    </main>
  );
}
