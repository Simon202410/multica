import { LINKS, mailto } from "@/lib/site";
import type { SiteCopy } from "./types";

export const zh: SiteCopy = {
  locale: "zh",
  htmlLang: "zh-Hans",
  nav: {
    home: { label: "概览", href: "/#app" },
    privacy: { label: "隐私", href: "/privacy/" },
    support: { label: "支持", href: "/support/" },
  },
  switchLocale: { label: "English", href: "/en/" },
  home: {
    hero: {
      title: "工作区，装进口袋。",
      lead: "Multica for iPhone 打开同一个工作区。回复在等你的智能体，跟进每一次运行，随手开一段新的对话。",
      primary: { label: "打开网页版", href: LINKS.web },
      secondary: { label: "看看 App", href: "#app" },
      shotAlt:
        "Multica iPhone 应用的聊天页：Fixture Agent 正在解释五次运行的数据对比，下面是一张运行环境表格，底部是收件箱、我的任务、聊天、更多四个标签。",
      shotCaption: "真实的 App 界面：和智能体的对话，以及它汇报的运行数据。",
    },
    capabilities: {
      title: "四件事，在手机上就能处理完。",
      items: [
        {
          title: "收件箱",
          body: "被提到、被指派、智能体在等你回话，都在一个列表里。点开就能回。",
        },
        {
          title: "我的任务",
          body: "按状态、优先级、项目筛选，和网页端看到的是同一批任务。",
        },
        {
          title: "聊天",
          body: "直接找任何一个智能体聊，发图片、发文件，接着上次的话题继续。",
        },
        {
          title: "运行",
          body: "正在跑的先看到。跑偏了就地取消，不用回到电脑前。",
        },
      ],
    },
    continuity: {
      title: "同一个工作区，不止一个入口。",
      lead: "手机、网页和桌面端共用一套账号和工作区。你在哪台设备上打开，看到的都是同一份进度。",
      items: [
        { title: "网页版", body: "在浏览器里打开，不用安装。", href: LINKS.web },
        { title: "桌面端", body: "长时间跟着运行，窗口一直留在旁边。" },
        { title: "iPhone", body: "离开工位以后，接着把事推进一步。" },
      ],
    },
    data: {
      title: "数据在哪里，说清楚。",
      body: "自托管时，工作区数据留在你自己的服务器上。使用 Multica Cloud 时，它托管在 AWS 和 Vercel 上。iPhone 应用只在你允许通知时向系统申请权限，也只在你主动添加附件时读取你选中的图片和文件。",
      link: { label: "阅读隐私政策", href: "/privacy/" },
    },
    get: {
      title: "获取 App",
      body: "iPhone 版本通过 App Store 分发。上架后，这里会直接给出下载链接。",
      rows: [
        { label: "App Store", value: "即将上架" },
        { label: "网页版", value: "multica.ai", href: LINKS.web },
        { label: "自托管", value: "用自己的服务器部署，并按 README 构建 iPhone 版本", href: LINKS.mobileReadme },
        { label: "支持", value: LINKS.email, href: mailto() },
      ],
    },
  },
  privacy: {
    title: "隐私政策",
    updated: "最后更新：2026 年 12 月 9 日",
    intro: [
      "本隐私政策说明 Index Labs (Hong Kong) Limited（下称「Multica」或「我们」）在你使用 iPhone 应用 Multica 时，如何收集、使用和共享个人信息。同一份政策也适用于 multica.ai 的网页端和桌面端。",
      "本政策不适用于你自行部署的 Multica。自托管部署的数据由部署方控制，它使用哪些 AI 服务商、集成或分析工具，取决于部署方的配置。",
      "本政策以英文版本为准。如中文版本与英文版本不一致，以英文版本为准。",
    ],
    sections: [
      {
        heading: "我们收集的信息",
        blocks: [
          {
            type: "list",
            items: [
              "账户信息：你的姓名、邮箱地址和头像。使用 Google 登录时，我们会从 Google 获得这些信息。你也可以填写语言、时区和个人简介。",
              "你创建的内容：工作区、任务、评论、聊天消息、附件，以及你发给智能体的指令。",
              "设备与应用信息：应用版本、iOS 版本、设备型号、客户端类型，以及随机生成的安装标识；推送通知所需的令牌；崩溃和错误报告。",
              "你主动选取的内容：只有在你添加附件时，我们才会读取你选中的图片或文件，不会访问相册和文件里的其他内容。",
              "推送通知：如果你允许通知，我们会通过 Apple 推送通知服务（APNs）投递提醒。你可以随时在 iOS 的「设置」里关闭，关闭后应用内仍然会显示这些内容。",
            ],
          },
        ],
      },
      {
        heading: "我们如何使用信息",
        blocks: [
          {
            type: "list",
            items: [
              "提供、运营和保护 Multica，包括登录、同步工作区、发送通知和邀请。",
              "回复支持请求和隐私相关的询问。",
              "了解使用情况、修复问题并改进产品。",
              "防止滥用，并履行法律义务。",
            ],
          },
        ],
      },
      {
        heading: "AI 功能",
        blocks: [
          {
            type: "p",
            text: "你的编码智能体运行在你自己的机器或你连接的运行时上，使用的是你配置的编码工具和账户。智能体在本机运行，不代表模型也在本机推理：这些工具会把提示词、代码、文件和工具调用结果发送给各自的模型服务商，并受你所用工具和账户的条款约束。",
          },
          {
            type: "p",
            text: "Multica Cloud 的部分功能（例如生成聊天标题、推荐后续操作）会把你的第一条聊天消息或最近几条消息，发送给我们选用的第三方大语言模型服务商来生成结果。Multica 不会用你的内容训练 AI 模型。",
          },
        ],
      },
      {
        heading: "我们与谁共享信息",
        blocks: [
          {
            type: "p",
            text: "你放进工作区的信息，会按工作区的权限设置，被其他成员和管理员，以及他们授权的智能体和集成看到。如果你的工作区属于某个组织，其中的内容由该组织管理。",
          },
          {
            type: "p",
            text: "除此之外，我们只会与帮助我们运营 Multica 的服务商，以及你选择连接的集成共享个人信息：",
          },
          {
            type: "list",
            items: [
              "Amazon Web Services：托管、文件存储和内容分发",
              "Vercel：网站和网页应用托管",
              "Stripe：付款和账单",
              "Resend：登录和邀请邮件",
              "PostHog：产品分析和崩溃报告",
              "Google：当你选择使用 Google 登录时",
              "大语言模型服务商：上文所述的 AI 功能",
              "你连接的集成，例如 Slack、飞书、钉钉、企业微信、Telegram、GitHub、GitLab，以及通过 Composio 连接的应用",
            ],
          },
          {
            type: "p",
            text: "在法律要求时，我们会披露相关信息；如果 Multica 发生合并、收购或资产出售，相关信息也可能转移给买方或继任方。",
          },
        ],
      },
      {
        heading: "信息的存储位置",
        blocks: [
          {
            type: "p",
            text: "Multica Cloud 托管在 Amazon Web Services 和 Vercel 上。我们和我们的服务商可能会在美国及其他国家或地区处理你的信息。无论在哪里处理，我们都会按照本政策保护这些信息。",
          },
        ],
      },
      {
        heading: "信息的保留期限",
        blocks: [
          {
            type: "p",
            text: "账户信息和工作区内容会在你的账户或工作区存在期间一直保留。工作区所有者删除工作区后，其中的任务、评论等内容会从 Multica Cloud 中移除，但用于恢复的备份在之后一段时间内仍可能包含副本。账单记录按会计和税务规定要求的期限保留；产品分析数据、崩溃报告和反馈，会在为你提供支持和改进 Multica 所需的期间内保留。",
          },
        ],
      },
      {
        heading: "你的选择和权利",
        blocks: [
          {
            type: "p",
            text: `根据你所在地的法律，你可能有权访问、更正、删除或导出你的个人信息，反对或限制某些处理，撤回已经给出的同意，以及向当地的数据保护机构投诉。你可以随时在应用里更新个人资料，也可以在设置中删除你拥有的工作区。其他请求，包括删除账户，请发邮件到 ${LINKS.email}，我们会在 30 天内回复。`,
          },
        ],
      },
      {
        heading: "安全",
        blocks: [
          {
            type: "p",
            text: "我们通过传输加密、访问控制和对集成凭据的加密存储来保护你的信息。没有任何系统是绝对安全的；如果你认为自己的账户已被盗用，请尽快联系我们。",
          },
        ],
      },
      {
        heading: "儿童",
        blocks: [
          {
            type: "p",
            text: "Multica 并非面向 16 岁以下的儿童，我们也不会在知情的情况下收集他们的个人信息。",
          },
        ],
      },
      {
        heading: "政策变更",
        blocks: [
          {
            type: "p",
            text: "我们可能会不时更新本政策。新版本会发布在本页面，并更新页首的日期。如有重大变更，我们会在生效前通知你。",
          },
        ],
      },
      {
        heading: "联系我们",
        blocks: [
          {
            type: "p",
            text: `Multica 由 Index Labs (Hong Kong) Limited 运营，并由其负责你的个人信息。如有隐私相关的问题或请求，请发邮件到 ${LINKS.email}。`,
          },
        ],
      },
    ],
  },
  support: {
    title: "支持",
    lead: "使用 iPhone 应用时遇到问题，或者想提一个建议。",
    channels: [
      { label: "邮件", value: LINKS.email, href: mailto() },
      { label: "文档", value: "multica.ai/docs", href: LINKS.docs },
      { label: "问题反馈", value: "GitHub Issues", href: `${LINKS.github}/issues` },
    ],
    faqTitle: "常见问题",
    faq: [
      {
        question: "用哪个账号登录？",
        answer: "和网页版同一个账号。输入邮箱，我们会发一封带验证码的邮件，填进去就登录了。",
      },
      {
        question: "手机上收不到通知？",
        answer: "先确认 iOS 的「设置」里 Multica 的通知是开着的，再确认这条任务确实指派给了你，或者有人在评论里提到了你。",
      },
      {
        question: "可以连自己的服务器吗？",
        answer: "可以。把 EXPO_PUBLIC_API_URL 指向你的实例，按 apps/mobile 的 README 构建自己的 iPhone 版本。",
      },
      {
        question: "消息发不出去怎么办？",
        answer: "发送失败的消息会留在输入框里，并给出重试。网络恢复后点一下重试即可，内容不会丢。",
      },
      {
        question: "怎么删除账号？",
        answer: `发邮件到 ${LINKS.email}，我们会在 30 天内处理。`,
      },
    ],
  },
  footer: {
    tagline: "人和智能体，同一个工作区。",
    columns: [
      {
        title: "产品",
        links: [
          { label: "网页版", href: LINKS.web },
          { label: "文档", href: LINKS.docs },
        ],
      },
      {
        title: "关于",
        links: [
          { label: "隐私政策", href: "/privacy/" },
          { label: "支持", href: "/support/" },
        ],
      },
      {
        title: "源码",
        links: [
          { label: "GitHub", href: LINKS.github },
          { label: "许可协议", href: LINKS.licensing },
        ],
      },
    ],
    legal: "© 2026 Index Labs (Hong Kong) Limited",
  },
};
