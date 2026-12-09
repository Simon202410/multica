import { LINKS, mailto } from "@/lib/site";
import type { SiteCopy } from "./types";

export const en: SiteCopy = {
  locale: "en",
  htmlLang: "en",
  nav: {
    home: { label: "Overview", href: "/en/#app" },
    privacy: { label: "Privacy", href: "/en/privacy/" },
    support: { label: "Support", href: "/en/support/" },
  },
  switchLocale: { label: "中文", href: "/" },
  home: {
    hero: {
      title: "The workspace, in your pocket.",
      lead: "Multica for iPhone opens the same workspace. Answer the agent waiting on you, follow every run, start a chat from wherever you are.",
      primary: { label: "Open the web app", href: LINKS.web },
      secondary: { label: "See the app", href: "#app" },
      shotAlt:
        "A chat screen in the Multica iPhone app: Fixture Agent explains how five runtimes compared, above a table of runtimes, and the inbox, my issues, chat, and more tabs at the bottom.",
      shotCaption: "The real app: a conversation with an agent and the run data it reported.",
    },
    capabilities: {
      title: "Four things you can finish from the phone.",
      items: [
        {
          title: "Inbox",
          body: "Mentions, assignments, and agents waiting on an answer, in one list. Open one and reply.",
        },
        {
          title: "My issues",
          body: "Filter by status, priority, or project. The same issues the web app has.",
        },
        {
          title: "Chat",
          body: "Talk to any agent, send images and files, and pick up where the last chat stopped.",
        },
        {
          title: "Runs",
          body: "Running work comes first. Cancel one on the spot when it has gone the wrong way.",
        },
      ],
    },
    continuity: {
      title: "One workspace, not one device.",
      lead: "The phone, the web app, and the desktop app share one account and one workspace. Wherever you open it, the progress is the same.",
      items: [
        { title: "Web app", body: "Open it in a browser, nothing to install.", href: LINKS.web },
        { title: "Desktop", body: "For long runs that stay open beside you." },
        { title: "iPhone", body: "For the rest of the day, once you leave the desk." },
      ],
    },
    data: {
      title: "Where your data lives.",
      body: "Self-hosted, workspace data stays on your own server. On Multica Cloud it is hosted on AWS and Vercel. The iPhone app asks iOS for notification permission only when you allow it, and reads only the images and files you pick when you add an attachment.",
      link: { label: "Read the privacy policy", href: "/en/privacy/" },
    },
    get: {
      title: "Get the app",
      body: "The iPhone app ships through the App Store. Once it is live, the download link goes here.",
      rows: [
        { label: "App Store", value: "Coming soon" },
        { label: "Web app", value: "multica.ai", href: LINKS.web },
        { label: "Self-host", value: "Deploy on your own server and build the iPhone app from the README", href: LINKS.mobileReadme },
        { label: "Support", value: LINKS.email, href: mailto() },
      ],
    },
  },
  privacy: {
    title: "Privacy policy",
    updated: "Last updated: December 9, 2026",
    intro: [
      "This policy explains how Index Labs (Hong Kong) Limited (\"Multica\", \"we\") collects, uses, and shares personal information when you use the Multica iPhone app. The same policy covers the web and desktop apps at multica.ai.",
      "It does not apply to a self-hosted deployment of Multica. The operator of that deployment controls its data: which AI providers, integrations, and analytics it uses depends on how they configured it.",
      "This English version is the authoritative one. If a translated version differs, this version controls.",
    ],
    sections: [
      {
        heading: "What we collect",
        blocks: [
          {
            type: "list",
            items: [
              "Account information: your name, email address, and avatar. If you sign in with Google we receive these from Google. You may also add a language, time zone, and bio.",
              "Content you create: workspaces, issues, comments, chat messages, attachments, and the instructions you give agents.",
              "Device and app information: app version, iOS version, device model, client type, a randomly generated installation identifier, the push token needed for notifications, and crash reports.",
              "Content you pick: only when you add an attachment do we read the images or files you select. We do not read the rest of your photo library or files.",
              "Push notifications: if you allow them, notifications are delivered through Apple Push Notification service (APNs). You can turn them off at any time in iOS Settings, and the app still shows the same items inside it.",
            ],
          },
        ],
      },
      {
        heading: "How we use it",
        blocks: [
          {
            type: "list",
            items: [
              "To provide, operate, and protect Multica, including sign-in, workspace sync, notifications, and invitations.",
              "To answer support and privacy requests.",
              "To understand usage, fix problems, and improve the product.",
              "To prevent abuse and meet legal obligations.",
            ],
          },
        ],
      },
      {
        heading: "AI features",
        blocks: [
          {
            type: "p",
            text: "Your coding agents run on your own machine or on a runtime you connected, using the coding tools and accounts you configured. An agent running locally does not mean the model runs locally: those tools send prompts, code, files, and tool results to their own model providers, under your tools' and accounts' terms.",
          },
          {
            type: "p",
            text: "Some Multica Cloud features, such as generating chat titles and suggesting follow-ups, send your first chat message or the most recent few to a third-party language model provider we use, to produce the result. Multica does not train AI models on your content.",
          },
        ],
      },
      {
        heading: "Who we share it with",
        blocks: [
          {
            type: "p",
            text: "Information you put in a workspace is visible to other members and admins, and to the agents and integrations they authorize, according to that workspace's permissions. If your workspace belongs to an organization, that organization manages its content.",
          },
          {
            type: "p",
            text: "Beyond that, we share personal information only with providers that help us run Multica, and with integrations you choose to connect:",
          },
          {
            type: "list",
            items: [
              "Amazon Web Services: hosting, file storage, and content delivery",
              "Vercel: website and web app hosting",
              "Stripe: payments and billing",
              "Resend: sign-in and invitation email",
              "PostHog: product analytics and crash reports",
              "Google: when you choose to sign in with Google",
              "Language model providers: the AI features described above",
              "Integrations you connect, such as Slack, Lark, DingTalk, WeCom, Telegram, GitHub, GitLab, and apps connected through Composio",
            ],
          },
          {
            type: "p",
            text: "We disclose information where the law requires it, and it may transfer to a buyer or successor if Multica is involved in a merger, acquisition, or sale of assets.",
          },
        ],
      },
      {
        heading: "Where it is stored",
        blocks: [
          {
            type: "p",
            text: "Multica Cloud is hosted on Amazon Web Services and Vercel. We and our providers may process your information in the United States and other countries. Wherever it is processed, this policy applies.",
          },
        ],
      },
      {
        heading: "How long we keep it",
        blocks: [
          {
            type: "p",
            text: "Account information and workspace content stay while your account or workspace exists. When a workspace owner deletes a workspace, its issues, comments, and other content are removed from Multica Cloud, but backups kept for recovery may still hold copies for a period afterwards. Billing records are kept as accounting and tax rules require. Product analytics, crash reports, and feedback are kept for as long as we need them to support you and improve Multica.",
          },
        ],
      },
      {
        heading: "Your choices and rights",
        blocks: [
          {
            type: "p",
            text: `Depending on where you live, you may have the right to access, correct, delete, or export your personal information, to object to or restrict some processing, to withdraw consent you gave, and to complain to your local data protection authority. You can update your profile in the app at any time, and delete workspaces you own in settings. For anything else, including deleting your account, email ${LINKS.email} and we will respond within 30 days.`,
          },
        ],
      },
      {
        heading: "Security",
        blocks: [
          {
            type: "p",
            text: "We protect your information with encryption in transit, access controls, and encrypted storage of integration credentials. No system is perfectly secure; if you think your account has been compromised, contact us as soon as you can.",
          },
        ],
      },
      {
        heading: "Children",
        blocks: [
          {
            type: "p",
            text: "Multica is not directed to children under 16, and we do not knowingly collect their personal information.",
          },
        ],
      },
      {
        heading: "Changes",
        blocks: [
          {
            type: "p",
            text: "We may update this policy from time to time. A new version is published on this page with a new date at the top. If a change is significant, we will tell you before it takes effect.",
          },
        ],
      },
      {
        heading: "Contact",
        blocks: [
          {
            type: "p",
            text: `Multica is operated by Index Labs (Hong Kong) Limited, which is responsible for your personal information. For privacy questions or requests, email ${LINKS.email}.`,
          },
        ],
      },
    ],
  },
  support: {
    title: "Support",
    lead: "Something is not working in the iPhone app, or you have a suggestion.",
    channels: [
      { label: "Email", value: LINKS.email, href: mailto() },
      { label: "Docs", value: "multica.ai/docs", href: LINKS.docs },
      { label: "Issues", value: "GitHub Issues", href: `${LINKS.github}/issues` },
    ],
    faqTitle: "Common questions",
    faq: [
      {
        question: "Which account do I sign in with?",
        answer: "The one you already use on the web app. Enter your email, we send a code, and you are in.",
      },
      {
        question: "No notifications on the phone?",
        answer: "Check that notifications for Multica are on in iOS Settings, then check that the issue was actually assigned to you or that someone mentioned you in a comment.",
      },
      {
        question: "Can I point it at my own server?",
        answer: "Yes. Point EXPO_PUBLIC_API_URL at your instance and build your own iPhone copy following the apps/mobile README.",
      },
      {
        question: "A message will not send.",
        answer: "A failed send stays in the composer with a retry. Tap retry once the network is back; the text is not lost.",
      },
      {
        question: "How do I delete my account?",
        answer: `Email ${LINKS.email} and we will handle it within 30 days.`,
      },
    ],
  },
  footer: {
    tagline: "People and agents, one workspace.",
    columns: [
      {
        title: "Product",
        links: [
          { label: "Web app", href: LINKS.web },
          { label: "Docs", href: LINKS.docs },
        ],
      },
      {
        title: "About",
        links: [
          { label: "Privacy policy", href: "/en/privacy/" },
          { label: "Support", href: "/en/support/" },
        ],
      },
      {
        title: "Source",
        links: [
          { label: "GitHub", href: LINKS.github },
          { label: "Licensing", href: LINKS.licensing },
        ],
      },
    ],
    legal: "© 2026 Index Labs (Hong Kong) Limited",
  },
};
