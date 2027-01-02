import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import { createServer } from "vite";

const pages = process.argv.includes("--pages");
const site = process.env.SITE_URL ? new URL(process.env.SITE_URL) : undefined;
if (
  (pages && !site) ||
  (site &&
    (!["https:", "http:"].includes(site.protocol) ||
      site.username ||
      site.password ||
      site.search ||
      site.hash ||
      (!pages && site.pathname !== "/")))
) {
  throw new Error(
    pages
      ? "Set SITE_URL to the GitHub Pages URL"
      : "SITE_URL must be the public HTTP(S) origin",
  );
}

const pkg = JSON.parse(await readFile("package.json", "utf8"));
const today = new Date().toISOString().slice(0, 10);
const shell = await readFile("dist/index.html", "utf8");
const vite = await createServer({
  ...(pages ? { mode: "pages" } : {}),
  cacheDir: "node_modules/.vite-prerender",
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: "custom",
  ssr: {
    resolve: { conditions: ["module", "module-sync", "import"] },
    noExternal: ["react-router-dom", "react-router"],
  },
  optimizeDeps: { noDiscovery: true, include: [] },
});

function escapeXml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function renderStaticHeader(base) {
  return createElement(
    "div",
    { className: "launch-nav-wrap" },
    createElement(
      "header",
      { className: "launch-nav" },
      createElement(
        "a",
        { href: base, className: "launch-brand" },
        createElement("img", {
          src: `${base}kanbrix.svg`,
          width: 32,
          height: 32,
          alt: "Kanbrix logo",
        }),
        createElement("span", { translate: "no", className: "notranslate" }, "Kanbrix"),
      ),
      createElement(
        "nav",
        { "aria-label": "Site" },
        createElement("a", { href: `${base}#demo` }, "Live board"),
        createElement("a", { href: `${base}user-guide/` }, "User guide"),
        createElement("a", { href: `${base}compare/` }, "Compare"),
        createElement("a", { href: `${base}service-desk/` }, "Service Desk"),
        createElement("a", { href: `${base}install/` }, "Install"),
        createElement(
          "a",
          {
            className: "launch-nav-cta",
            href: "https://github.com/toozuuu/kanbrix",
          },
          "GitHub →",
        ),
      ),
    ),
  );
}

function renderStaticCta(base) {
  return createElement(
    "section",
    {
      "aria-label": "Get started with Kanbrix",
      className:
        "mt-12 rounded-2xl border border-border bg-card p-6 sm:p-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between",
    },
    createElement(
      "div",
      { className: "space-y-1" },
      createElement(
        "h2",
        { className: "text-xl font-bold text-foreground" },
        "Self-host Kanbrix in 15 seconds",
      ),
      createElement(
        "p",
        { className: "text-sm text-muted-foreground" },
        "Runs on 1 vCPU & 1 GB RAM under AGPL-3.0 with zero per-seat fees.",
      ),
    ),
    createElement(
      "div",
      { className: "flex flex-wrap gap-3" },
      createElement(
        "a",
        { href: `${base}#demo`, className: "launch-btn-primary" },
        "Try live board",
      ),
      createElement(
        "a",
        { href: `${base}install/`, className: "launch-btn-secondary" },
        "Docker quickstart",
      ),
      createElement(
        "a",
        {
          href: "https://github.com/toozuuu/kanbrix",
          className: "launch-btn-secondary",
        },
        "Star on GitHub",
      ),
    ),
  );
}

function renderStaticFooter(base, version) {
  return createElement(
    "footer",
    { className: "launch-footer" },
    createElement(
      "div",
      { className: "launch-footer-inner" },
      createElement(
        "div",
        { className: "launch-footer-brand" },
        createElement("img", {
          src: `${base}kanbrix.svg`,
          width: 24,
          height: 24,
          alt: "",
        }),
        createElement("span", { translate: "no", className: "notranslate" }, `Kanbrix v${version}`),
      ),
      createElement(
        "div",
        { className: "launch-footer-links" },
        createElement("a", { href: base }, "Home"),
        createElement("a", { href: `${base}user-guide/` }, "Visual User Guide"),
        createElement("a", { href: `${base}compare/` }, "Compare vs Jira & Linear"),
        createElement("a", { href: `${base}service-desk/` }, "Service Desk & ITSM"),
        createElement("a", { href: `${base}install/` }, "Install with Docker"),
        createElement(
          "a",
          {
            href: "https://github.com/toozuuu/kanbrix",
            target: "_blank",
            rel: "noopener noreferrer",
          },
          "GitHub",
        ),
      ),
    ),
  );
}

try {
  const { StaticRouter } = await vite.ssrLoadModule("react-router-dom");
  const { LandingPage, LANDING_DESCRIPTION, LANDING_FAQS, LANDING_FEATURES } =
    await vite.ssrLoadModule("/src/pages/LandingPage.tsx");
  const { LandingUserGuide, USER_GUIDE_SECTIONS } = await vite.ssrLoadModule(
    "/src/pages/LandingUserGuide.tsx",
  );
  const base = vite.config.base;
  const canonical = site && new URL(base, site);
  const markup = renderToStaticMarkup(
    createElement(
      StaticRouter,
      {
        location: base,
        basename: base,
      },
      createElement(LandingPage, { marketingOnly: pages }),
    ),
  );
  let home = shell.replace(
    '<div id="root"></div>',
    () => `<div id="root">${markup}</div>`,
  );

  const primaryImage = canonical
    ? new URL("og-card.png", canonical).href
    : undefined;
  const logoUrl = canonical ? new URL("kanbrix.svg", canonical).href : undefined;

  const screenshots = canonical
    ? USER_GUIDE_SECTIONS.map((section) => ({
        "@type": "ImageObject",
        url: new URL(`guide/${section.image}`, canonical).href,
        caption: `${section.title} — ${section.alt}`,
        width: 1280,
        height: 800,
      }))
    : undefined;

  const organization = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "Kanbrix",
    url: canonical ? canonical.href : "https://github.com/toozuuu/kanbrix",
    sameAs: ["https://github.com/toozuuu/kanbrix"],
    ...(logoUrl ? { logo: logoUrl } : {}),
  };

  const softwareApp = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Kanbrix",
    alternateName: "Kanbrix Open-Source Jira & Service Desk Alternative",
    softwareVersion: pkg.version,
    applicationCategory: "BusinessApplication",
    applicationSubCategory: "ProjectManagementApplication",
    operatingSystem: "Web, Linux, macOS, Windows, Docker, Kubernetes",
    isAccessibleForFree: true,
    license: "https://www.gnu.org/licenses/agpl-3.0.en.html",
    codeRepository: "https://github.com/toozuuu/kanbrix",
    downloadUrl: "https://github.com/toozuuu/kanbrix/releases",
    keywords:
      "open source jira alternative, open source jira service management alternative, self-hosted itsm, self-hosted software forge, self-hosted git hosting, self-hosted kanban, scrum board, cmdb asset management, customer portal, rust issue tracker, docker compose project management, ci cd actions, oci registry, mcp server, keycloak sso, scim 2.0, mariadb bridge, agpl-3.0",
    memoryRequirements:
      "1 GB RAM minimum (prebuilt images); 2-4 GB RAM recommended for teams",
    storageRequirements:
      "10 GB SSD minimum; 40 GB+ NVMe SSD or S3 for Git repositories and packages",
    description: LANDING_DESCRIPTION,
    author: {
      "@type": "Organization",
      name: "Kanbrix",
      url: "https://github.com/toozuuu/kanbrix",
    },
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
    },
    featureList: [
      ...LANDING_FEATURES.map(({ title }) => title),
      "ITIL Service Desk, Branded Customer Help Center, Business-Hours SLAs & CSAT",
      "CAB Approvals, Change Freezes, Deployment Gates & Assets/CMDB Dependency Graph",
      "Delivery Timeline from Support Ticket to Verified Production Deployment",
      "Portfolio P50/P80 Forecasting, Offline Whiteboard & Declarative Workspace Apps",
    ],
    ...(canonical ? { url: canonical.href } : {}),
    ...(screenshots
      ? { screenshot: screenshots }
      : primaryImage
        ? { screenshot: primaryImage }
        : {}),
  };

  const faqPage = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: LANDING_FAQS.map(({ question, answer }) => ({
      "@type": "Question",
      name: question,
      acceptedAnswer: { "@type": "Answer", text: answer },
    })),
  };

  const buildHowTo = (baseUrlObj) => ({
    "@context": "https://schema.org",
    "@type": "HowTo",
    name: "How to Use Kanbrix — Full Self-Hosted Project Management, ITSM & Software Forge Guide",
    description:
      "Step-by-step visual guide covering all 16 Kanbrix modules: Dashboard, Projects, Kanban Boards, Issue Details, Backlog & Sprints, Native Git & Pull Requests, CI/CD Actions, Docs, Service Desk, Customer Portal, Assets & CMDB, Package Registry, Portfolio & Whiteboard, Settings, AI Bot Governance, and Team Members / SCIM 2.0.",
    totalTime: "PT15M",
    step: USER_GUIDE_SECTIONS.map((section, idx) => ({
      "@type": "HowToStep",
      position: idx + 1,
      name: `${section.title} (${section.route})`,
      text: `${section.summary} ${section.steps.join(" ")}`,
      ...(baseUrlObj && canonical
        ? {
            url: new URL(`#${section.id}`, baseUrlObj).href,
            image: new URL(`guide/${section.image}`, canonical).href,
          }
        : {}),
    })),
  });

  const userGuideHowTo = buildHowTo(canonical);

  const serializeLd = (data) => JSON.stringify(data).replaceAll("<", "\\u003c");
  const headTags = [
    `<script type="application/ld+json">${serializeLd(organization)}</script>`,
    `<script type="application/ld+json">${serializeLd(softwareApp)}</script>`,
    `<script type="application/ld+json">${serializeLd(faqPage)}</script>`,
    `<script type="application/ld+json">${serializeLd(userGuideHowTo)}</script>`,
  ];

  let robots = [
    "User-agent: *",
    "Allow: /",
    "Disallow: /api/",
    "Disallow: /login",
    "Disallow: /register",
    "Disallow: /forgot-password",
    "Disallow: /reset-password",
    "Disallow: /oauth/",
    "Disallow: /dashboard",
    "Disallow: /my-work",
    "Disallow: /settings",
    "Disallow: /members",
    "",
  ].join("\n");

  const llmsLines = [
    "# Kanbrix",
    "",
    "> Open-source, self-hosted Jira & Jira Service Management alternative and software forge built with Rust (Axum), PostgreSQL / MariaDB, and React / Rust WASM (AGPL-3.0).",
    "",
    "Kanbrix gives engineering, IT, and operations teams multi-board Kanban and Scrum, sprints, milestones, downloadable SHA-256 release assets, an end-to-end Delivery Timeline, ITIL Service Desk (Branded Customer Help Center, Queues, Business-Hours SLAs, CSAT, CAB Approvals, Change Freezes, Deployment Gates, Alerts, On-Call, Statuspage, Problems, Assets & CMDB), project docs with public sharing and dark-mode Mermaid diagrams, native Git hosting (Smart HTTP, SSH keys, branch protection), Pull Requests with AI code review, self-hosted Kanbrix Actions CI/CD with Automatic CI, a built-in OCI/npm/Cargo/PyPI/generic package registry, Portfolio P50/P80 forecasting, an offline-capable Whiteboard, ForgeFed federation, Enterprise SCIM 2.0, Keycloak OIDC SSO, a governed AI Bot (Ollama/OpenAI/Grok/OpenRouter), an OAuth 2.1 / stdio MCP connector, a native Rust L1 HashMap + optional L2 Redis cache, a MariaDB compatibility bridge, and an optional zero-npm Rust WebAssembly frontend.",
    "",
    "## Hardware Requirements",
    "- Minimum (Starter / 1-15 users, prebuilt GHCR images): 1 vCPU (amd64 or arm64), 1 GB RAM, 10 GB SSD.",
    "- Recommended (Team / 15-100 users): 2 vCPU, 2-4 GB RAM, 40 GB NVMe SSD.",
    "- Organization (100+ users / Kubernetes Helm): 4+ vCPU, 8 GB RAM, 100 GB+ NVMe or S3/R2 object storage.",
    "- Building from source: 2+ vCPU and 4 GB RAM (or 2 GB RAM + 2 GB swap) for Rust/Vite compilation.",
    "",
    "## Key Links",
    "- Repository: https://github.com/toozuuu/kanbrix",
    "- Releases: https://github.com/toozuuu/kanbrix/releases",
    ...(canonical
      ? [
          `- Website: ${canonical.href}`,
          `- Full 16-Chapter Visual User Guide: ${new URL("user-guide/", canonical).href}`,
        ]
      : []),
  ];

  const llmsFullLines = [
    ...llmsLines,
    "",
    "## Visual User Guide Chapters (16 Sections)",
    ...USER_GUIDE_SECTIONS.map(
      (s) => `- Chapter ${s.chapter} — ${s.title} (${s.route}): ${s.summary}`,
    ),
    "",
    "## Frequently Asked Questions",
    ...LANDING_FAQS.flatMap((f) => [`### ${f.question}`, f.answer, ""]),
  ];

  if (canonical && primaryImage) {
    const website = serializeLd({
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: "Kanbrix",
      url: canonical.href,
      inLanguage: "en",
      description: LANDING_DESCRIPTION,
      publisher: { "@type": "Organization", name: "Kanbrix" },
    });
    home = home
      .replace(
        /<meta property="og:image" content="[^"]*"\s*\/?>/i,
        `<meta property="og:image" content="${primaryImage}" />`,
      )
      .replace(
        /<meta name="twitter:image" content="[^"]*"\s*\/?>/i,
        `<meta name="twitter:image" content="${primaryImage}" />`,
      );
    headTags.unshift(
      `<link rel="canonical" href="${canonical.href}">`,
      `<meta property="og:url" content="${canonical.href}">`,
      `<script type="application/ld+json">${website}</script>`,
    );

    const sitemapEntries = [
      {
        loc: canonical.href,
        priority: "1.0",
        changefreq: "weekly",
        images: [
          {
            loc: primaryImage,
            title: "Kanbrix — Open-Source Self-Hosted Jira, Service Desk & Software Forge",
            caption: LANDING_DESCRIPTION,
          },
        ],
      },
    ];

    if (pages) {
      await copyFile(
        new URL("../../../docs/screenshots/kanban-board.png", import.meta.url),
        "dist/kanban-board.png",
      );

      // 1. Standalone static /user-guide/ page with all 16 visual chapters
      const userGuideUrl = new URL("user-guide/", canonical).href;
      const userGuideTitle =
        "Full Kanbrix User Guide (16 Chapters with Live Screenshots)";
      const userGuideDesc =
        "Complete visual walkthrough of every Kanbrix module: Dashboard, Projects, Kanban Boards, Issue Details, Backlog & Sprints, Native Git & PRs, Actions CI/CD, Docs, Service Desk, Customer Portal, Assets & CMDB, Package Registry, Portfolio & Whiteboard, Settings, AI Bot Governance, and SCIM 2.0.";
      const userGuideMarkup = renderToStaticMarkup(
        createElement(
          "div",
          { className: "launch" },
          renderStaticHeader(base),
          createElement(
            "main",
            null,
            createElement(
              "nav",
              {
                "aria-label": "Breadcrumb",
                className:
                  "pt-6 flex flex-wrap items-center gap-2 text-sm text-muted-foreground",
              },
              createElement(
                "a",
                { href: base, className: "underline hover:text-foreground" },
                "Kanbrix Home",
              ),
              createElement("span", { "aria-hidden": "true" }, "/"),
              createElement("span", null, "Full User Guide"),
            ),
            createElement(LandingUserGuide),
            renderStaticCta(base),
          ),
          renderStaticFooter(base, pkg.version),
        ),
      );
      const userGuideBreadcrumbLd = serializeLd({
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Kanbrix", item: canonical.href },
          {
            "@type": "ListItem",
            position: 2,
            name: "Full User Guide",
            item: userGuideUrl,
          },
        ],
      });
      const userGuideHowToLd = serializeLd(buildHowTo(new URL("user-guide/", canonical)));
      const userGuideHtml = shell
        .replace(/<script type="module"[^>]*><\/script>/g, "")
        .replace(/<link rel="modulepreload"[^>]*>/g, "")
        .replace('<div id="root"></div>', () => userGuideMarkup)
        .replace(/<title>[^<]*<\/title>/, `<title>${userGuideTitle} | Kanbrix</title>`)
        .replace(
          /(<meta (?:name|property)="(?:og:title|twitter:title)" content=")[^"]*"/g,
          `$1${userGuideTitle} | Kanbrix"`,
        )
        .replace(
          /(<meta (?:name|property)="(?:description|og:description|twitter:description)" content=")[^"]*"/g,
          `$1${userGuideDesc}"`,
        )
        .replace(
          /<meta property="og:image" content="[^"]*"\s*\/?>/i,
          `<meta property="og:image" content="${primaryImage}" />`,
        )
        .replace(
          /<meta name="twitter:image" content="[^"]*"\s*\/?>/i,
          `<meta name="twitter:image" content="${primaryImage}" />`,
        )
        .replace(
          "</head>",
          `<link rel="canonical" href="${userGuideUrl}">\n<meta property="og:url" content="${userGuideUrl}">\n<script type="application/ld+json">${userGuideBreadcrumbLd}</script>\n<script type="application/ld+json">${userGuideHowToLd}</script>\n</head>`,
        );
      await mkdir("dist/user-guide", { recursive: true });
      await writeFile("dist/user-guide/index.html", userGuideHtml);
      sitemapEntries.push({
        loc: userGuideUrl,
        priority: "0.95",
        changefreq: "weekly",
        images: USER_GUIDE_SECTIONS.map((s) => ({
          loc: new URL(`guide/${s.image}`, canonical).href,
          title: `Kanbrix — ${s.title}`,
          caption: s.alt,
        })),
      });

      // 2. 13 static markdown SEO guides
      const guideLinks = {
        "DEPLOYMENT.md": "../install/",
        "MANUAL-INSTALL.md": "../manual-install/",
        "IMPORT-FROM-JIRA.md": "../import-from-jira/",
        "COMPARE.md": "../compare/",
        "SERVICE-DESK.md": "../service-desk/",
        "MCP.md": "../mcp/",
        "MCP-OAUTH-HTTPS.md": "../mcp-oauth/",
        "KEYCLOAK.md": "../keycloak-sso/",
        "OAUTH-GITHUB-GITLAB.md": "../oauth-github-gitlab/",
        "ARCHITECTURE.md": "../architecture/",
        "MARIADB.md": "../mariadb/",
        "WASM-FRONTEND.md": "../wasm/",
        "CACHING.md": "../caching/",
        "screenshots/kanban-board.png": "../kanban-board.png",
      };
      const guides = [
        {
          path: "compare",
          file: "COMPARE.md",
          title: "Kanbrix vs Jira Cloud, Linear, Plane & Forgejo",
          description:
            "Side-by-side comparison of Kanbrix against Jira Cloud, Jira Service Management, Linear, Plane, and Forgejo for self-hosted engineering teams.",
          priority: "0.95",
          image: "guide/03-kanban.webp",
        },
        {
          path: "service-desk",
          file: "SERVICE-DESK.md",
          title:
            "Open-Source Self-Hosted Jira Service Management Alternative (ITSM & CMDB)",
          description:
            "Self-host ITIL Service Desk, Branded Customer Help Center, business-hours SLAs, CAB approvals, deployment gates, alerts, Statuspage, and Assets/CMDB with Kanbrix.",
          priority: "0.95",
          image: "guide/09-service-desk.webp",
        },
        {
          path: "install",
          file: "DEPLOYMENT.md",
          title: "Self-host Kanbrix with Docker Compose & Kubernetes",
          description:
            "Install Kanbrix with Docker Compose, prebuilt multi-arch GHCR images, Caddy HTTPS, or Kubernetes Helm in minutes on 1 vCPU / 1 GB RAM.",
          priority: "0.9",
          image: "guide/02-projects.webp",
        },
        {
          path: "manual-install",
          file: "MANUAL-INSTALL.md",
          title: "Install Kanbrix Bare-Metal on Arch Linux & Debian (No Docker)",
          description:
            "Run Kanbrix natively as a single Rust binary with PostgreSQL and systemd on Arch Linux, Debian, or Ubuntu without Docker.",
          priority: "0.8",
          image: "guide/01-dashboard.webp",
        },
        {
          path: "import-from-jira",
          file: "IMPORT-FROM-JIRA.md",
          title: "Import Jira, GitHub, Linear & Forgejo Issues into Kanbrix",
          description:
            "Preview external tickets, map workflow statuses, and migrate projects from Jira, GitHub, Linear, or Forgejo into Kanbrix with zero lock-in.",
          priority: "0.85",
          image: "guide/15-integrations-ai.webp",
        },
        {
          path: "mcp",
          file: "MCP.md",
          title: "Connect ChatGPT, Claude, Cursor & Copilot via MCP",
          description:
            "Use Kanbrix's built-in Model Context Protocol (MCP) server over local stdio or remote HTTPS OAuth 2.1.",
          priority: "0.85",
          image: "guide/15-integrations-ai.webp",
        },
        {
          path: "mcp-oauth",
          file: "MCP-OAUTH-HTTPS.md",
          title: "Remote HTTPS MCP Server with OAuth 2.1 & PKCE",
          description:
            "Deploy Kanbrix's remote HTTPS MCP endpoint with OAuth 2.1 PKCE authentication for cloud AI coding assistants.",
          priority: "0.75",
          image: "guide/15-integrations-ai.webp",
        },
        {
          path: "keycloak-sso",
          file: "KEYCLOAK.md",
          title: "Keycloak OIDC SSO & SCIM 2.0 Role Sync for Kanbrix",
          description:
            "Run Kanbrix with Keycloak OIDC single sign-on, Single Logout, SCIM 2.0 user provisioning, and automatic workspace role synchronization.",
          priority: "0.8",
          image: "guide/16-members.webp",
        },
        {
          path: "oauth-github-gitlab",
          file: "OAUTH-GITHUB-GITLAB.md",
          title: "GitHub & GitLab OAuth Sign-In for Self-Hosted Kanbrix",
          description:
            "Enable social OAuth sign-in with GitHub and GitLab accounts on your self-hosted Kanbrix instance.",
          priority: "0.7",
          image: "guide/14-settings-automations.webp",
        },
        {
          path: "mariadb",
          file: "MARIADB.md",
          title: "Run Kanbrix on MariaDB 10.11+ (PostgreSQL Wire Bridge)",
          description:
            "Deploy Kanbrix on existing MariaDB 10.11+ infrastructure using the built-in Rust PostgreSQL-to-MariaDB compatibility bridge.",
          priority: "0.8",
          image: "guide/14-settings-automations.webp",
        },
        {
          path: "wasm",
          file: "WASM-FRONTEND.md",
          title: "Zero-NPM Rust WebAssembly Frontend for Kanbrix",
          description:
            "Run Kanbrix with an ultra-lightweight pure Rust WebAssembly (WASM) UI alongside the React + Vite frontend.",
          priority: "0.75",
          image: "guide/03-kanban.webp",
        },
        {
          path: "caching",
          file: "CACHING.md",
          title: "Tiered Rust In-Memory L1 + Optional Redis L2 Caching",
          description:
            "How Kanbrix achieves sub-millisecond reads with a built-in Rust L1 HashMap cache and optional Redis L2 horizontal scaling.",
          priority: "0.7",
          image: "guide/01-dashboard.webp",
        },
        {
          path: "architecture",
          file: "ARCHITECTURE.md",
          title: "Kanbrix Architecture (Rust Axum, PostgreSQL, React)",
          description:
            "Technical overview of Kanbrix's modular Rust monolith, PostgreSQL schema, Redis cache, Git Smart HTTP, Actions runners, and WebSocket sync.",
          priority: "0.75",
          image: "guide/08-docs.webp",
        },
      ];

      llmsLines.push("", "## Guides");
      llmsFullLines.push("", "## Technical & Comparison Guides");
      for (const guide of guides) {
        const url = new URL(`${guide.path}/`, canonical).href;
        const guideImg = new URL(guide.image, canonical).href;
        const markdown = await readFile(
          new URL(`../../../docs/${guide.file}`, import.meta.url),
          "utf8",
        );
        const related = guides
          .filter((other) => other.path !== guide.path)
          .slice(0, 6);
        const content = renderToStaticMarkup(
          createElement(
            "div",
            { className: "launch" },
            renderStaticHeader(base),
            createElement(
              "main",
              {
                className: "mx-auto max-w-4xl px-5 py-10",
              },
              createElement(
                "nav",
                {
                  "aria-label": "Breadcrumb",
                  className:
                    "mb-8 flex flex-wrap items-center gap-2 text-sm text-muted-foreground",
                },
                createElement(
                  "a",
                  { href: base, className: "underline hover:text-foreground" },
                  "Kanbrix Home",
                ),
                createElement("span", { "aria-hidden": "true" }, "/"),
                createElement("span", null, guide.title),
              ),
              createElement(
                "article",
                { className: "prose max-w-none dark:prose-invert" },
                createElement(
                  ReactMarkdown,
                  {
                    urlTransform: (u) => guideLinks[u] ?? defaultUrlTransform(u),
                    components: {
                      code: (props) =>
                        createElement("code", {
                          ...props,
                          translate: "no",
                          className: [props.className, "notranslate"]
                            .filter(Boolean)
                            .join(" "),
                        }),
                      pre: (props) =>
                        createElement("pre", {
                          ...props,
                          translate: "no",
                          className: [props.className, "notranslate"]
                            .filter(Boolean)
                            .join(" "),
                        }),
                    },
                  },
                  markdown,
                ),
              ),
              renderStaticCta(base),
              createElement(
                "aside",
                {
                  "aria-label": "Related Kanbrix guides",
                  className: "mt-10 border-t border-border pt-8",
                },
                createElement(
                  "h2",
                  { className: "mb-4 text-lg font-semibold text-foreground" },
                  "Explore more Kanbrix guides",
                ),
                createElement(
                  "ul",
                  { className: "grid gap-2 sm:grid-cols-2 text-sm" },
                  createElement(
                    "li",
                    null,
                    createElement(
                      "a",
                      {
                        href: `${base}user-guide/`,
                        className: "text-primary underline hover:opacity-80",
                      },
                      "Full 16-Chapter Visual User Guide",
                    ),
                  ),
                  ...related.map((other) =>
                    createElement(
                      "li",
                      { key: other.path },
                      createElement(
                        "a",
                        {
                          href: `../${other.path}/`,
                          className: "text-primary underline hover:opacity-80",
                        },
                        other.title,
                      ),
                    ),
                  ),
                ),
              ),
            ),
            renderStaticFooter(base, pkg.version),
          ),
        );
        const breadcrumbLd = serializeLd({
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "Kanbrix", item: canonical.href },
            { "@type": "ListItem", position: 2, name: guide.title, item: url },
          ],
        });
        const articleLd = serializeLd({
          "@context": "https://schema.org",
          "@type": "TechArticle",
          headline: guide.title,
          description: guide.description,
          url,
          image: guideImg,
          dateModified: today,
          inLanguage: "en",
          author: { "@type": "Organization", name: "Kanbrix" },
          publisher: {
            "@type": "Organization",
            name: "Kanbrix",
            ...(logoUrl ? { logo: { "@type": "ImageObject", url: logoUrl } } : {}),
          },
        });
        const html = shell
          .replace(/<script type="module"[^>]*><\/script>/g, "")
          .replace(/<link rel="modulepreload"[^>]*>/g, "")
          .replace('<div id="root"></div>', () => content)
          .replace(/<title>[^<]*<\/title>/, `<title>${guide.title} | Kanbrix</title>`)
          .replace(
            /(<meta (?:name|property)="(?:og:title|twitter:title)" content=")[^"]*"/g,
            `$1${guide.title} | Kanbrix"`,
          )
          .replace(
            /(<meta (?:name|property)="(?:description|og:description|twitter:description)" content=")[^"]*"/g,
            `$1${guide.description}"`,
          )
          .replace(
            /<meta property="og:type" content="[^"]*"\s*\/?>/i,
            '<meta property="og:type" content="article" />',
          )
          .replace(
            /<meta property="og:image" content="[^"]*"\s*\/?>/i,
            `<meta property="og:image" content="${primaryImage}" />`,
          )
          .replace(
            /<meta name="twitter:image" content="[^"]*"\s*\/?>/i,
            `<meta name="twitter:image" content="${primaryImage}" />`,
          )
          .replace(
            "</head>",
            `<link rel="canonical" href="${url}">\n<meta property="og:url" content="${url}">\n<script type="application/ld+json">${breadcrumbLd}</script>\n<script type="application/ld+json">${articleLd}</script>\n</head>`,
          );
        await mkdir(`dist/${guide.path}`, { recursive: true });
        await writeFile(`dist/${guide.path}/index.html`, html);
        sitemapEntries.push({
          loc: url,
          priority: guide.priority,
          changefreq: "weekly",
          images: [{ loc: guideImg, title: guide.title, caption: guide.description }],
        });
        llmsLines.push(`- [${guide.title}](${url}): ${guide.description}`);
        llmsFullLines.push(`- [${guide.title}](${url}): ${guide.description}`);
      }
    }

    await writeFile(
      "dist/sitemap.xml",
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${sitemapEntries
        .map((e) => {
          const imgXml = (e.images ?? [])
            .map(
              (img) =>
                `    <image:image>\n      <image:loc>${escapeXml(img.loc)}</image:loc>\n      <image:title>${escapeXml(img.title)}</image:title>\n      <image:caption>${escapeXml(img.caption)}</image:caption>\n    </image:image>`,
            )
            .join("\n");
          return `  <url>\n    <loc>${escapeXml(e.loc)}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>${e.changefreq}</changefreq>\n    <priority>${e.priority}</priority>${imgXml ? `\n${imgXml}` : ""}\n  </url>`;
        })
        .join("\n")}\n</urlset>\n`,
    );
    robots += `Sitemap: ${new URL("sitemap.xml", canonical).href}\n`;
  }

  home = home.replace("</head>", () => `${headTags.join("\n")}\n</head>`);
  await writeFile("dist/robots.txt", robots);
  await writeFile("dist/llms.txt", `${llmsLines.join("\n")}\n`);
  await writeFile("dist/llms-full.txt", `${llmsFullLines.join("\n")}\n`);
  const appHtml = shell.includes('name="robots"')
    ? shell.replace(
        /<meta\s+name="robots"\s+content="[^"]*"\s*\/?>/i,
        '<meta name="robots" content="noindex, nofollow" />',
      )
    : shell.replace(
        "</head>",
        '<meta name="robots" content="noindex, nofollow" /></head>',
      );
  if (!pages) await writeFile("dist/app.html", appHtml);
  await writeFile("dist/index.html", home);
} finally {
  await vite.close();
}
