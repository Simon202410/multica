export type Locale = "zh" | "en";

export type Link = {
  label: string;
  href: string;
};

export type TextBlock =
  | { type: "p"; text: string }
  | { type: "list"; items: string[] };

export type Section = {
  heading: string;
  blocks: TextBlock[];
};

export type SiteCopy = {
  locale: Locale;
  htmlLang: string;
  nav: { home: Link; privacy: Link; support: Link };
  switchLocale: Link;
  home: {
    hero: {
      title: string;
      lead: string;
      primary: Link;
      secondary: Link;
      shotAlt: string;
      shotCaption: string;
    };
    capabilities: { title: string; items: { title: string; body: string }[] };
    continuity: {
      title: string;
      lead: string;
      items: { title: string; body: string; href?: string }[];
    };
    data: { title: string; body: string; link: Link };
    get: {
      title: string;
      body: string;
      rows: { label: string; value: string; href?: string }[];
    };
  };
  privacy: {
    title: string;
    updated: string;
    intro: string[];
    sections: Section[];
  };
  support: {
    title: string;
    lead: string;
    channels: { label: string; value: string; href: string }[];
    faqTitle: string;
    faq: { question: string; answer: string }[];
  };
  footer: {
    tagline: string;
    columns: { title: string; links: Link[] }[];
    legal: string;
  };
};
