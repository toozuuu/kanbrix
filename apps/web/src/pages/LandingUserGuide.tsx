import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Expand,
  Lightbulb,
  X,
} from "lucide-react";

export type GuideCategory = "all" | "plan" | "forge" | "service" | "admin";

export interface GuideSection {
  id: string;
  chapter: string;
  category: Exclude<GuideCategory, "all">;
  categoryLabel: string;
  route: string;
  title: string;
  summary: string;
  image: string;
  alt: string;
  steps: string[];
  tip: string;
}

const GUIDE_CATEGORIES: Array<{ id: GuideCategory; label: string }> = [
  { id: "all", label: "All sections" },
  { id: "plan", label: "Plan & Track" },
  { id: "forge", label: "Code, CI & Packages" },
  { id: "service", label: "Service Desk & ITIL" },
  { id: "admin", label: "Portfolio & Admin" },
];

export const USER_GUIDE_SECTIONS: GuideSection[] = [
  {
    id: "guide-dashboard",
    chapter: "01",
    category: "plan",
    categoryLabel: "Plan & Track",
    route: "/dashboard",
    title: "Dashboard & Daily Overview",
    summary:
      "Start every morning with a live pulse of your active project: total issues, items assigned to you, in-progress work, completion ratio, and upcoming or overdue deadlines.",
    image: "01-dashboard.webp",
    alt: "Kanbrix Dashboard showing KPI cards for total issues, assigned items, in-progress work, completion bar, Assigned to You list, and Project deadlines",
    steps: [
      "Switch workspaces or active projects from the left sidebar at any time.",
      "Filter the Assigned to You feed by All, High/Urgent, or Active to focus on top priorities.",
      "Check Project deadlines on the right to spot overdue or due-today tickets early.",
      "Click Customize to rearrange widgets or use + New Issue (shortcut: c) to log work immediately.",
    ],
    tip: "Press / or . anywhere in the app to open the Command Palette, or press g then k to jump straight to the Kanban board.",
  },
  {
    id: "guide-projects",
    chapter: "02",
    category: "plan",
    categoryLabel: "Plan & Track",
    route: "/projects",
    title: "Projects, Templates & One-Click Sample Workspace",
    summary:
      "Organize engineering, IT, and product teams into dedicated projects with custom keys, visibility rules, workflow presets, and a one-click sample project to explore every module.",
    image: "02-projects.webp",
    alt: "Kanbrix Projects page showing the Sample Forge+ Product card with management action toolbar, Load sample project button, and Made for you templates",
    steps: [
      "Click Load sample project to seed a full Forge+ showcase with issues, sprints, docs, Git repo, PRs, CI runs, and packages.",
      "Click + New Project or pick a Made for you template (Kanban, Scrum, IT Service Desk, or Incident Management).",
      "Use the icon toolbar inside each project card to configure email intake, SLA policies, recurring rules, boards, workflows, or visibility.",
      "Click Open Board on any card to set it as your active project and jump directly into execution.",
    ],
    tip: "Each project has an independent workflow, board layout, Git repository list, and Service Desk portal configuration.",
  },
  {
    id: "guide-kanban",
    chapter: "03",
    category: "plan",
    categoryLabel: "Plan & Track",
    route: "/kanban",
    title: "Multi-Board Kanban, Views & Releases",
    summary:
      "Visualize continuous delivery across multiple boards per project with drag-and-drop columns, WIP limits, JQL-style search filters, saved custom filters, and Timeline/Calendar/Releases tabs.",
    image: "03-kanban.webp",
    alt: "Kanbrix Kanban Board showing Todo, In Progress, In Review, and Done columns with priority badges, story points, custom filters, and view switcher tabs",
    steps: [
      "Drag issue cards between columns (or use the accessible Move… dropdown on each card for keyboard-only updates).",
      "Switch views along the toolbar between Board, List, Timeline, Calendar, Summary, and Releases.",
      "Filter rapidly with search queries (for example priority:high), Assignee, Sprint, or saved Custom filters.",
      "Create multiple views with + New board (such as a dedicated Bug Triage Board) and toggle Standup mode during daily syncs.",
    ],
    tip: "Turn on Select mode in the top toolbar to bulk-update status, assignee, priority, or sprint across multiple tickets at once.",
  },
  {
    id: "guide-issue-detail",
    chapter: "04",
    category: "plan",
    categoryLabel: "Plan & Track",
    route: "/issues/:id",
    title: "Issue Detail, Attachments, Delivery Timeline & QA",
    summary:
      "Answer every engineering and support question from one ticket: rich descriptions, drag-and-drop attachments up to 100 MiB, subtasks, linked issues, delivery timeline, QA test coverage, and AI Assistant.",
    image: "04-issue-detail.webp",
    alt: "Kanbrix Issue Detail modal displaying title, description, drag-and-drop attachment dropzone up to 100 MiB, subtasks, linked issues, comments, and metadata sidebar",
    steps: [
      "Click any card or bookmarkable /issues/:id URL to open the full ticket workspace.",
      "Drop screenshots, PDFs, logs, or screen recordings (up to 100 MiB each) into Attachments, or paste directly from your clipboard.",
      "Track status, priority, assignees, sprint, component, release version, and start/due dates in the right-hand Issue details panel.",
      "Scroll to Activity, Delivery Timeline, and AI Assistant to inspect linked PRs, CI checks, deployments, customer impact, and comments.",
    ],
    tip: "Reference Closes KEY-123 inside a Pull Request description to link the commit automatically and close the ticket on merge.",
  },
  {
    id: "guide-backlog",
    chapter: "05",
    category: "plan",
    categoryLabel: "Plan & Track",
    route: "/backlog",
    title: "Backlog Grooming & Sprint Planning",
    summary:
      "Plan time-boxed iterations with sprint goals, date ranges, story-point totals, and one-click backlog triage so teams always know what ships next.",
    image: "05-backlog.webp",
    alt: "Kanbrix Sprint Planning & Backlog page displaying an active sprint with goal, story points total, issue rows, and Complete Sprint action",
    steps: [
      "Click + New Sprint to define a sprint name, goal, and start/end dates.",
      "Filter the backlog by keyword or priority and move ready tickets into upcoming sprints.",
      "Monitor committed story points and completion percentage in the sprint header bar.",
      "Click Complete Sprint at the end of the cycle to carry unfinished items cleanly into the next sprint or backlog.",
    ],
    tip: "Completed sprint throughput feeds directly into the Portfolio P50/P80 delivery forecaster.",
  },
  {
    id: "guide-code-git",
    chapter: "06",
    category: "forge",
    categoryLabel: "Code, CI & Packages",
    route: "/code",
    title: "Native Git Hosting, Branches & Pull Requests",
    summary:
      "Host bare Git repositories right beside your boards with Smart HTTP push/pull, OpenSSH keys, branch protection rules, unified PR diffs, inline code reviews, and ForgeFed federation.",
    image: "06-code-git.webp",
    alt: "Kanbrix Code & Git Repositories page showing clone URL, Files, Commits, Pull requests, Actions, and Branch protection tabs with repository file tree and README",
    steps: [
      "Click + New repository to create a bare Git repository linked to the active project.",
      "Copy the HTTPS clone URL and authenticate with your password or a Personal Access Token (kbx_pat_...) from Personal Settings.",
      "Switch between Files, Commits, Pull requests, and Branch protection to inspect diffs, leave inline comments, and enforce required reviews.",
      "Download source snapshots anytime with .tar.gz or run one-click AI Code Review inside any Pull Request.",
    ],
    tip: "Enable Branch protection on main to require passing CI checks and pull request approvals before merging.",
  },
  {
    id: "guide-actions-ci",
    chapter: "07",
    category: "forge",
    categoryLabel: "Code, CI & Packages",
    route: "/code (Actions)",
    title: "Kanbrix Actions CI/CD, Automatic CI & Runners",
    summary:
      "Automate builds, tests, and gated production deployments on your own self-hosted runners with masked secrets, automatic push/PR triggers, concurrency limits, and change-approval enforcement.",
    image: "07-actions-ci.webp",
    alt: "Kanbrix Actions CI/CD panel inside Code showing Workflow runs, Self-hosted runners, Secrets, Automatic CI configuration, manual dispatch form, and run history",
    steps: [
      "Open the Actions tab inside any repository and expand Automatic CI to configure push/PR branch and path triggers.",
      "Register a self-hosted runner under Self-hosted runners and store encrypted build credentials under Secrets.",
      "Trigger ad-hoc pipelines with Workflow name + Branch/tag -> Run workflow, or let pushes and PR updates trigger runs automatically.",
      "Inspect step logs, retry failed runs, or link deployment jobs to protected environments that enforce Service Desk change approvals.",
    ],
    tip: "Protected deployment jobs automatically re-verify approvals, required checks, and active change freezes right when a runner picks them up.",
  },
  {
    id: "guide-docs",
    chapter: "08",
    category: "forge",
    categoryLabel: "Code, CI & Packages",
    route: "/docs",
    title: "Project Docs, Mermaid Diagrams & Public Sharing",
    summary:
      "Keep architecture specs, runbooks, and release notes next to your tickets with nested pages, Markdown import, dark-mode Mermaid diagrams, version history, and controlled public links.",
    image: "08-docs.webp",
    alt: "Kanbrix Project Docs page showing nested page tree on the left and Architecture Overview with a rendered dark-mode Mermaid system flow diagram on the right",
    steps: [
      "Create nested pages with + New page or bring existing Markdown documentation in via Import .md.",
      "Click Edit to author rich Markdown including fenced mermaid code blocks that render live diagrams.",
      "Click Share to generate a public link with View, Comment, or Edit permissions for external stakeholders.",
      "Use Comments to discuss highlighted passages and History to compare or restore any earlier revision.",
    ],
    tip: "Docs published in a Service Desk project automatically power Knowledge Base search and Virtual Agent deflection in the Customer Help Center.",
  },
  {
    id: "guide-service-desk",
    chapter: "09",
    category: "service",
    categoryLabel: "Service Desk & ITIL",
    route: "/service-desk",
    title: "Service Desk, Queues, Business-Hours SLAs & ITIL",
    summary:
      "Run full IT Service Management alongside engineering: triaged queues, business-hours SLA calendars, CSAT surveys, CAB approvals, change freezes, deployment gates, alerts, on-call rotations, and problem records.",
    image: "09-service-desk.webp",
    alt: "Kanbrix Service Desk & ITIL workspace showing tabs for Queues & Replies, Portal Forms & Orgs, SLAs CSAT & KB, Approvals & Changes, Alerts On-Call & Status, and Problems",
    steps: [
      "Work incoming tickets from Queues & Replies using built-in queues (All Open, Unassigned, Urgent, Waiting for Customer) or custom auto-assigned queues.",
      "Configure your branded portal, dynamic request forms, and Customer Organizations under Portal, Forms & Orgs.",
      "Define timezone-aware working hours, holidays, and response/resolution targets under SLAs, CSAT & KB.",
      "Manage CAB approvals, change freeze windows, protected deployment environments, alert webhooks, on-call rotations, and known problems in the remaining ITIL tabs.",
    ],
    tip: "Click Send CSAT on any resolved ticket to generate a one-click customer satisfaction link.",
  },
  {
    id: "guide-customer-portal",
    chapter: "10",
    category: "service",
    categoryLabel: "Service Desk & ITIL",
    route: "/portal/:slug",
    title: "Branded Customer Help Center & Virtual Agent",
    summary:
      "Give external customers a clean, self-service portal with Knowledge Base suggestions, an interactive Virtual Agent, dynamic request forms, file attachments, and one-click fix confirmation.",
    image: "10-customer-portal.webp",
    alt: "Kanbrix Branded Customer Help Center showing Knowledge Base search bar, Ask Assistant button, categorized request types, dynamic form fields, and attachment upload",
    steps: [
      "Enable the portal in Service Desk -> Portal, Forms & Orgs and share its /portal/<slug> link with customers.",
      "Customers can search Knowledge Base articles or click Ask Assistant before submitting a request.",
      "Customers select a Request Type (Incidents, Service Requests, Change Requests), fill custom fields, and attach PDFs, screenshots, or videos up to 100 MiB.",
      "Signed-in portal customers track all requests under My Requests, edit tickets before engineering starts work, and confirm or reopen delivered fixes.",
    ],
    tip: "Customer portal sessions are completely isolated from internal workspace accounts—internal notes never leak to customers.",
  },
  {
    id: "guide-assets-cmdb",
    chapter: "11",
    category: "service",
    categoryLabel: "Service Desk & ITIL",
    route: "/assets",
    title: "Assets & CMDB Dependency Graph",
    summary:
      "Maintain a structured Configuration Management Database of servers, databases, microservices, laptops, and licenses with JSON attributes and upstream/downstream dependency links.",
    image: "11-assets-cmdb.webp",
    alt: "Kanbrix Assets & CMDB page showing Object Schemas, CMDB Inventory with SVC-CHECKOUT, DB-PG-01, and SRV-API-01, and the Dependency Graph relations",
    steps: [
      "Create Object Schemas on the left (such as Production Server, Microservice, or Hardware) to classify infrastructure.",
      "Register inventory items in CMDB Inventory with keys, lifecycle status, and custom JSON metadata (region, CPU, engine, owner).",
      "Connect services to servers and databases in the Dependency Graph (runs_on, depends_on, hosts) to map blast radius.",
      "Filter by schema or search by asset key during incident triage and change-risk reviews.",
    ],
    tip: "Mapping checkout-gateway -> prod-api-eu-01 -> prod-postgres-primary helps approvers immediately see what a planned maintenance window impacts.",
  },
  {
    id: "guide-packages",
    chapter: "12",
    category: "forge",
    categoryLabel: "Code, CI & Packages",
    route: "/packages",
    title: "Built-in Package & OCI Container Registry",
    summary:
      "Publish and download Docker/OCI container images (/v2/), npm packages, Cargo crates, PyPI wheels, and generic release binaries with automatic SHA-256 verification and Local or S3 storage.",
    image: "12-packages.webp",
    alt: "Kanbrix Package & Container Registry page showing ecosystem filter pills, CLI upload snippets, package list, and selected npm package details with SHA-256 digest and Download button",
    steps: [
      "Filter packages by ecosystem: Docker / OCI, npm, Cargo, PyPI, or Generic binaries.",
      "Copy the ready-made curl, npm config, or OCI /v2/ CLI snippet from the top cards to push directly from your terminal or CI runner.",
      "Click + Publish package to upload release artifacts straight from the browser.",
      "Select any package to inspect versions, file sizes, download counts, and immutable SHA-256 checksums.",
    ],
    tip: "Pair the built-in registry with Kanbrix Actions so every tagged release builds, tests, and publishes artifacts on your own infrastructure.",
  },
  {
    id: "guide-portfolio-whiteboard",
    chapter: "13",
    category: "admin",
    categoryLabel: "Portfolio & Admin",
    route: "/portfolio",
    title: "Portfolio, P50/P80 Forecasting, Whiteboard & Apps",
    summary:
      "Manage cross-project delivery from one executive command center: Monte Carlo P50/P80 forecasts, shared releases, an offline-capable Whiteboard canvas, resource capacity, declarative Workspace Apps, and Extensions.",
    image: "13-portfolio-whiteboard.webp",
    alt: "Kanbrix Portfolio & Governance page showing Scenarios & forecasts, Whiteboard, Offline, Applications, Resources & costs, and Extensions tabs with sticky notes on the Whiteboard canvas",
    steps: [
      "Open Portfolio Overview to inspect cross-project completion health, open/overdue issue counts, and the searchable Audit Log.",
      "Use Scenarios & forecasts to simulate cross-project due-date shifts, capture forecast snapshots, and coordinate shared releases.",
      "Switch to Whiteboard to brainstorm with sticky notes, shapes, and frames, save named snapshots, and convert notes straight into tracked issues.",
      "Use Resources & costs, Applications, and Extensions to track team allocations, build custom no-code views, and install sandboxed local extensions.",
    ],
    tip: "Whiteboard edits queue locally if you go offline and reconcile automatically with conflict detection once your connection returns.",
  },
  {
    id: "guide-settings",
    chapter: "14",
    category: "admin",
    categoryLabel: "Portfolio & Admin",
    route: "/settings",
    title: "Workspace Profile, Workflows & System Controls",
    summary:
      "Configure workspace identity, custom project statuses and transition rules, personal API tokens and SSH keys, and system-level instance settings from one clean panel.",
    image: "14-settings-automations.webp",
    alt: "Kanbrix Settings page showing navigation for Workspace, Organization, Project workflow, Integrations, Personal, and System with workspace profile and project quick links",
    steps: [
      "Update your Workspace name, avatar, and URL slug under Workspace, or jump straight to any project's Boards and Workflow.",
      "Open Project workflow to customize columns, WIP limits, status categories, and allowed transitions.",
      "Open Personal to generate Personal Access Tokens (kbx_pat_...), add OpenSSH public keys, and configure notifications.",
      "Admins can check System health, cache status (L1 HashMap / L2 Redis), and registration settings under System.",
    ],
    tip: "Use the MCP Connect button in the top header to link Claude, ChatGPT, Cursor, or VS Code Copilot to your workspace over OAuth 2.1 or stdio.",
  },
  {
    id: "guide-ai-automations",
    chapter: "15",
    category: "admin",
    categoryLabel: "Portfolio & Admin",
    route: "/settings (Integrations)",
    title: "Built-in AI Bot Governance, Automations & Sync",
    summary:
      "Connect self-hosted Ollama, OpenAI, Grok, or OpenRouter with strict daily budgets, retention policies, and role limits—plus multi-step workflow automations, webhooks, ticket exchange, and Jira/GitHub/Linear imports.",
    image: "15-integrations-ai.webp",
    alt: "Kanbrix Settings Integrations panel showing Built-in AI Bot configuration with Provider, Model, API Base URL, custom system prompt, daily request budget, retention days, and allowed roles",
    steps: [
      "Choose your LLM provider (OpenAI, Grok, OpenRouter, or a local Ollama/OpenAI-compatible endpoint) and set your model and custom system prompt.",
      "Set Daily request budget, Retention (days), and Allowed roles so AI usage stays predictable and governed.",
      "Scroll down to configure Automation Studio (visual multi-step rules with dry-run simulation), Outbound Webhooks, and Cross-Workspace Ticket Exchange.",
      "Use External Sync to import or bridge existing projects from Jira, GitHub, Linear, or Forgejo with field mapping.",
    ],
    tip: "Once enabled, teammates can mention @bot inside any ticket comment for automatic summaries, triage suggestions, or release-note drafts.",
  },
  {
    id: "guide-members",
    chapter: "16",
    category: "admin",
    categoryLabel: "Portfolio & Admin",
    route: "/members",
    title: "Team Members, Organization Teams & SCIM 2.0",
    summary:
      "Manage workspace membership, role-based access control (Owner, Admin, Member, Viewer), reusable Organization Teams for Git & project permissions, and Enterprise SCIM 2.0 directory provisioning.",
    image: "16-members.webp",
    alt: "Kanbrix Team Members page showing workspace member table, Organization Teams section with @core-engineering, and Enterprise SCIM 2.0 Provisioning token generator",
    steps: [
      "Click + Invite Member to add teammates with Owner, Admin, Member, or Viewer permissions.",
      "Create Organization Teams (for example @core-engineering) with Read, Write, or Admin access to grant repository and project permissions by group.",
      "For enterprise SSO deployments, generate a scoped SCIM 2.0 bearer token to sync users and groups automatically from Okta, Microsoft Entra ID, or Keycloak.",
      "Revoke or rotate SCIM tokens and adjust member roles at any time with full audit trail logging.",
    ],
    tip: "Pair SCIM 2.0 with the bundled Keycloak OIDC Docker overlay for single sign-on, Single Logout, and automatic role synchronization.",
  },
];

export function LandingUserGuide() {
  const [category, setCategory] = useState<GuideCategory>("all");
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const lastTriggerRef = useRef<HTMLButtonElement | null>(null);

  const visibleSections =
    category === "all"
      ? USER_GUIDE_SECTIONS
      : USER_GUIDE_SECTIONS.filter((s) => s.category === category);

  const activeLightbox =
    lightboxIndex !== null ? visibleSections[lightboxIndex] ?? null : null;

  useEffect(() => {
    if (lightboxIndex === null) return;
    closeBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLightboxIndex(null);
      } else if (e.key === "ArrowRight") {
        setLightboxIndex((i) =>
          i === null ? null : (i + 1) % visibleSections.length,
        );
      } else if (e.key === "ArrowLeft") {
        setLightboxIndex((i) =>
          i === null
            ? null
            : (i - 1 + visibleSections.length) % visibleSections.length,
        );
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      lastTriggerRef.current?.focus();
    };
  }, [lightboxIndex, visibleSections.length]);

  const baseUrl = import.meta.env.BASE_URL;

  return (
    <section
      id="user-guide"
      className="launch-section"
      aria-labelledby="user-guide-heading"
    >
      <div className="launch-section-head launch-guide-head">
        <div className="launch-guide-eyebrow">
          <BookOpen size={15} aria-hidden="true" />
          <span>Complete visual walkthrough · {USER_GUIDE_SECTIONS.length} chapters</span>
        </div>
        <h2 id="user-guide-heading">Full Kanbrix User Guide</h2>
        <p>
          Explore every module in Kanbrix with live screenshots and step-by-step
          instructions—from daily Kanban boards and Sprint planning to native
          Git, CI/CD Actions, Service Desk, CMDB, Package Registry, Whiteboard,
          and AI governance.
        </p>
      </div>

      <div
        className="launch-guide-filters"
        role="tablist"
        aria-label="Filter user guide sections"
      >
        {GUIDE_CATEGORIES.map((cat) => {
          const count =
            cat.id === "all"
              ? USER_GUIDE_SECTIONS.length
              : USER_GUIDE_SECTIONS.filter((s) => s.category === cat.id).length;
          const active = category === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={active}
              className="launch-guide-tab"
              onClick={() => {
                setCategory(cat.id);
                setLightboxIndex(null);
              }}
            >
              <span>{cat.label}</span>
              <span className="launch-guide-tab-count">{count}</span>
            </button>
          );
        })}
      </div>

      <nav className="launch-guide-toc" aria-label="User guide chapters">
        {visibleSections.map((section) => (
          <a key={section.id} href={`#${section.id}`} className="launch-guide-pill">
            <span className="launch-guide-pill-num">{section.chapter}</span>
            <span>{section.title}</span>
          </a>
        ))}
      </nav>

      <div className="launch-guide-list">
        {visibleSections.map((section, index) => {
          const imgSrc = `${baseUrl}guide/${section.image}`;
          const reverse = index % 2 === 1;
          return (
            <article
              key={section.id}
              id={section.id}
              className="launch-guide-card"
              data-reverse={reverse ? "true" : undefined}
            >
              <div className="launch-guide-body">
                <div className="launch-guide-meta">
                  <span className="launch-guide-chapter">Chapter {section.chapter}</span>
                  <span className="launch-guide-cat">{section.categoryLabel}</span>
                  <code translate="no" className="notranslate launch-guide-route">{section.route}</code>
                </div>
                <h3>{section.title}</h3>
                <p className="launch-guide-summary">{section.summary}</p>
                <ol className="launch-guide-steps">
                  {section.steps.map((step, stepIdx) => (
                    <li key={step}>
                      <span className="launch-guide-step-num" aria-hidden="true">
                        {stepIdx + 1}
                      </span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
                <p className="launch-guide-tip">
                  <Lightbulb size={15} aria-hidden="true" />
                  <span>
                    <strong>Tip:</strong> {section.tip}
                  </span>
                </p>
              </div>

              <figure className="launch-guide-media">
                <div className="launch-guide-shot-chrome" aria-hidden="true">
                  <span className="demo-dots">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span translate="no" className="notranslate demo-chrome-path">kanbrix {section.route}</span>
                </div>
                <button
                  type="button"
                  className="launch-guide-shot-btn"
                  aria-label={`Inspect full-size screenshot for ${section.title}`}
                  onClick={(e) => {
                    lastTriggerRef.current = e.currentTarget;
                    setLightboxIndex(index);
                  }}
                >
                  <img
                    src={imgSrc}
                    alt={section.alt}
                    width={1280}
                    height={800}
                    loading="lazy"
                    decoding="async"
                  />
                  <span className="launch-guide-zoom-badge" aria-hidden="true">
                    <Expand size={14} />
                    <span>Zoom</span>
                  </span>
                </button>
                <figcaption>{section.alt}</figcaption>
              </figure>
            </article>
          );
        })}
      </div>

      {activeLightbox && lightboxIndex !== null && (
        <div
          className="launch-lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Screenshot preview: ${activeLightbox.title}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setLightboxIndex(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") setLightboxIndex(null);
          }}
        >
          <div className="launch-lightbox-dialog">
            <div className="launch-lightbox-bar">
              <div className="launch-lightbox-title">
                <span className="launch-guide-chapter">
                  Chapter {activeLightbox.chapter}
                </span>
                <strong>{activeLightbox.title}</strong>
                <code className="launch-guide-route">{activeLightbox.route}</code>
              </div>
              <div className="launch-lightbox-controls">
                <button
                  type="button"
                  aria-label="Previous chapter screenshot"
                  onClick={() =>
                    setLightboxIndex(
                      (lightboxIndex - 1 + visibleSections.length) %
                        visibleSections.length,
                    )
                  }
                >
                  <ChevronLeft size={18} aria-hidden="true" />
                </button>
                <span className="launch-lightbox-counter">
                  {lightboxIndex + 1} / {visibleSections.length}
                </span>
                <button
                  type="button"
                  aria-label="Next chapter screenshot"
                  onClick={() =>
                    setLightboxIndex((lightboxIndex + 1) % visibleSections.length)
                  }
                >
                  <ChevronRight size={18} aria-hidden="true" />
                </button>
                <button
                  ref={closeBtnRef}
                  type="button"
                  aria-label="Close screenshot preview"
                  onClick={() => setLightboxIndex(null)}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
            </div>
            <div className="launch-lightbox-stage">
              <img
                src={`${baseUrl}guide/${activeLightbox.image}`}
                alt={activeLightbox.alt}
                width={1280}
                height={800}
              />
            </div>
            <p className="launch-lightbox-caption">{activeLightbox.summary}</p>
          </div>
        </div>
      )}
    </section>
  );
}
