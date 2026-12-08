import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { DemoBoard, initial, stages, tasks, type BoardProps } from "./DemoBoard";
import type { ComponentType } from "react";
import { Link } from "react-router-dom";
import {
  ArrowDown, ArrowRight, Check, ChevronDown, ClipboardList, Columns3, Copy, FileText,
  GitBranch, List, RotateCcw, Server, Share2, SlidersHorizontal, Terminal,
} from "lucide-react";
import { useDocumentMeta } from "../lib/useDocumentMeta";
import { copyTextToClipboard } from "../lib/utils";
import { version as featuredVersion } from "../../package.json";
import "./landing.css";

const stableVersion = "1.2.0";
const dockerQuickstart = `git clone https://github.com/toozuuu/kanbrix.git\ncd kanbrix\ndocker compose up --build --wait`;

export const LANDING_DESCRIPTION =
  "Self-host Kanbrix, an open-source Jira alternative with multi-board Kanban and Scrum, public shared docs with highlight comments, a built-in AI Bot, Keycloak SSO, and an MCP connector.";

export const LANDING_FEATURES = [
  {
    icon: FileText,
    title: "Project docs, public sharing & comments",
    body: "Write release notes, specs, and handoffs in the same project—and share them externally with full control.",
    details: [
      "Share any doc via a public link with View only, Can comment, or Can edit access—with conflict protection and guest version history.",
      "Highlight any section of a document to post inline quoted comments or turn highlighted text into a tracked project issue in one click.",
      "Mention teammates with @mentions and embed dark-mode aware Mermaid diagrams in Markdown docs.",
    ],
  },
  {
    icon: Terminal,
    title: "Built-in AI Bot, dev tools & MCP",
    body: "Use a workspace AI Bot directly on tickets, connect coding assistants via MCP, and track time in one place.",
    details: [
      "Configure OpenAI, Grok (xAI), OpenRouter, or custom endpoints to break down issues into subtasks, draft release notes, triage, and auto-reply to @bot.",
      "Connect ChatGPT, Claude, Cursor, Copilot, or Claude Code via OAuth 2.1 or stdio MCP with tools, resources, and prompts.",
      "Copy formatted Markdown ticket context for AI agents, run a built-in timer, and send native Slack/Discord webhook cards.",
    ],
    guide: {
      href: "https://github.com/toozuuu/kanbrix/blob/main/docs/MCP.md",
      label: "Set up the MCP connector",
    },
  },
  {
    icon: Columns3,
    title: "Multi-board, Roadmap & Releases",
    body: "Run multiple boards, private projects, inline List quick-edit, Jira-style Releases, and a public customer Roadmap with feature voting.",
  },
  {
    icon: ClipboardList,
    title: "Portfolio, SLA & Recurring Tasks",
    body: "Track cross-project health, live SLA countdown badges, recurring scheduled issues, inbound email-to-ticket, and CSV/JSON audit log export.",
  },
  {
    icon: SlidersHorizontal,
    title: "JQL filters, forms & export",
    body: "Filter with OR clauses, multi-assignee tokens, and saved quick filters; customize issue forms; export to CSV or JSON.",
  },
  {
    icon: Server,
    title: "Self-hosted Docker & Keycloak SSO",
    body: "Deploy with Docker Compose, a single Rust binary, PostgreSQL, and optional Keycloak OIDC SSO with Single Logout and role sync.",
  },
];

export const LANDING_FAQS = [
  {
    question: "Is Kanbrix a free, open-source Jira alternative?",
    answer:
      "Yes. Kanbrix is open-source issue tracking and project management software you can self-host for personal and non-commercial use on your own servers or Docker.",
  },
  {
    question: "Can external users view, comment on, or edit shared docs without an account?",
    answer:
      "Yes. Toggle public sharing on any project doc and choose View only, Can comment, or Can edit. External users can highlight text to add section comments, and every external edit is saved to version history with their name so your team can review or restore earlier versions.",
  },
  {
    question: "Does Kanbrix support Keycloak SSO and built-in AI?",
    answer:
      "Yes. Run the included Keycloak Docker overlay for OIDC SSO with Single Logout and optional workspace role sync while keeping local login intact, and connect OpenAI, Grok (xAI), OpenRouter, or custom endpoints for the built-in AI Bot.",
  },
  {
    question: "Does Kanbrix support multi-board projects, sprints, and releases?",
    answer:
      "Yes. Create multiple boards per project with per-board Dashboards, customize columns and WIP limits, assign multiple teammates per ticket, and bundle completed work with the Jira-style board Release modal.",
  },
  {
    question: "Which coding assistants can connect through MCP?",
    answer:
      "The built-in Model Context Protocol (MCP) connector works with ChatGPT, Claude, Cursor, GitHub Copilot Chat in VS Code, and Claude Code over local stdio or remote HTTPS with OAuth 2.1 (native, Auth0, or Keycloak).",
  },
  {
    question: "Can I track time without a separate app?",
    answer:
      "Yes. Start and stop the built-in timer on a ticket. Kanbrix saves the time entry and shows the ticket’s total logged time alongside story points.",
  },
];

const ARCHITECTURE_SPECS = [
  { label: "Backend", value: "Rust + Axum single binary" },
  { label: "Database", value: "PostgreSQL + SQLx migrations" },
  { label: "Identity", value: "Keycloak OIDC SSO + 2FA" },
  { label: "AI & MCP", value: "Built-in AI Bot + OAuth 2.1 MCP" },
];

const useBoardLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function LandingPage({ marketingOnly = false }: { marketingOnly?: boolean }) {
  useDocumentMeta({
    title: "Kanbrix | Self-Hosted Jira Alternative",
    description: LANDING_DESCRIPTION,
  });
  const [positions, setPositions] = useState(initial);
  const [list, setList] = useState(false);
  const [notice, setNotice] = useState("");
  const [shareUrl, setShareUrl] = useState("");
  const [copiedCmd, setCopiedCmd] = useState(false);
  useEffect(() => {
    const saved = new URLSearchParams(window.location.search).get("demo");
    if (saved && /^[012]{3}$/.test(saved)) setPositions([...saved].map(Number));
  }, []);
  const demo = useRef<HTMLElement>(null);
  const previousCardPositions = useRef(new Map<string, DOMRect>());
  const focusedCard = useRef<string | undefined>(undefined);
  const [Board, setBoard] = useState<ComponentType<BoardProps>>(() => DemoBoard);
  useEffect(() => {
    let active = true;
    const load = () => { void import("./DraggableDemo").then(module => {
      if (active) setBoard(() => module.default);
    }).catch(() => {}); };
    if (!demo.current || !window.IntersectionObserver) { load(); return () => { active = false; }; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); load(); }
    }, { rootMargin: "150px" });
    observer.observe(demo.current);
    return () => { active = false; observer.disconnect(); };
  }, []);
  function captureBoard() {
    const cards = demo.current?.querySelectorAll<HTMLElement>("[data-demo-card]");
    const active = document.activeElement;
    focusedCard.current = active?.matches("[data-demo-action]")
      ? active.closest<HTMLElement>("[data-demo-card]")?.dataset.demoCard
      : undefined;
    previousCardPositions.current.clear();
    if (!window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches) return;
    cards?.forEach(card => {
      const ticket = card.firstElementChild;
      if (card.dataset.demoCard && ticket) {
        previousCardPositions.current.set(card.dataset.demoCard, ticket.getBoundingClientRect());
      }
    });
  }

  useBoardLayoutEffect(() => {
    demo.current?.querySelectorAll<HTMLElement>("[data-demo-card]").forEach(card => {
      const key = card.dataset.demoCard;
      if (!key) return;
      if (focusedCard.current === key) {
        card.querySelector<HTMLElement>("[data-demo-action]")?.focus({ preventScroll: true });
      }
      const previous = previousCardPositions.current.get(key);
      if (!previous || typeof card.animate !== "function") return;
      card.getAnimations().forEach(animation => { animation.cancel(); });
      const next = card.getBoundingClientRect();
      const x = previous.left - next.left;
      const y = previous.top - next.top;
      if (Math.abs(x) < 1 && Math.abs(y) < 1) return;
      card.animate(
        [{ translate: `${x}px ${y}px` }, { translate: "0 0" }],
        { duration: 360, easing: "cubic-bezier(.2,.75,.25,1)" },
      );
    });
    previousCardPositions.current.clear();
    focusedCard.current = undefined;
  }, [positions, list]);

  function move(index: number, next = (positions[index] + 1) % stages.length) {
    if (positions[index] === next) return;
    captureBoard();
    setPositions(previous => previous.map((value, i) => i === index ? next : value));
    setNotice(`${tasks[index].title} moved to ${stages[next]}`);
    setShareUrl("");
  }
  function changeView(next: boolean) {
    if (list === next) return;
    captureBoard();
    setList(next);
  }
  async function share() {
    const url = new URL("/", window.location.origin);
    url.searchParams.set("demo", positions.join(""));
    url.hash = "demo";
    if (await copyTextToClipboard(url.href)) {
      setNotice("Board link copied.");
    } else {
      setShareUrl(url.href);
      setNotice("Select and copy your board link.");
    }
  }
  async function copyQuickstart() {
    if (await copyTextToClipboard(dockerQuickstart)) {
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    }
  }

  const done = positions.filter(stage => stage === 2).length;
  const featuredCapabilities = LANDING_FEATURES.filter(f => Boolean(f.details));
  const coreCapabilities = LANDING_FEATURES.filter(f => !f.details);

  return (
    <div className="launch">
      <div className="launch-nav-wrap">
        <header className="launch-nav">
          <Link to="/" className="launch-brand">
            <img src={`${import.meta.env.BASE_URL}kanbrix.svg`} width="32" height="32" alt="Kanbrix logo" />
            <span>Kanbrix</span>
          </Link>
          <nav aria-label="Site">
            <a href="#demo">Live board</a>
            <a href="#features">Capabilities</a>
            <a href="#self-host">Self-host</a>
            <a href="#faq">FAQ</a>
            {marketingOnly ? (
              <a className="launch-nav-cta" href="https://github.com/toozuuu/kanbrix">
                GitHub <ArrowRight size={15} aria-hidden="true" />
              </a>
            ) : (
              <Link className="launch-nav-cta" to="/login">
                Sign in <ArrowRight size={15} aria-hidden="true" />
              </Link>
            )}
          </nav>
        </header>
      </div>

      <main>
        <section className="launch-hero">
          <div className="launch-copy">
            <div className="launch-release">
              <span className="launch-release-dot" aria-hidden="true" />
              <a href={`https://github.com/toozuuu/kanbrix/releases/tag/v${stableVersion}`}>
                Kanbrix v{stableVersion}
              </a>
              {featuredVersion !== stableVersion && (
                <span>Previewing v{featuredVersion}</span>
              )}
            </div>
            <h1>Issue tracking that stays on your hardware.</h1>
            <p>
              Plan sprints, track issues, write project docs, and connect coding agents in one fast workspace.
              Built with Rust and PostgreSQL—deploy on your own server in minutes.
            </p>
            <div className="launch-actions">
              {marketingOnly ? (
                <a className="launch-btn-primary" href={`${import.meta.env.BASE_URL}install/`}>
                  Install with Docker <ArrowRight size={16} aria-hidden="true" />
                </a>
              ) : (
                <Link className="launch-btn-primary" to="/register">
                  Create an account <ArrowRight size={16} aria-hidden="true" />
                </Link>
              )}
              <a className="launch-btn-secondary" href="#demo">
                Try the live board <ArrowDown size={15} aria-hidden="true" />
              </a>
            </div>
            <div className="launch-proof" aria-label="Key capabilities">
              <span>Multi-board Kanban, Scrum &amp; Releases</span>
              <span>Public shared docs &amp; highlight comments</span>
              <span>Built-in AI Bot, Keycloak SSO &amp; MCP</span>
            </div>
          </div>

          <div className="release-preview">
            <div className="release-heading">
              <span><GitBranch size={16} aria-hidden="true" /> Release workflow</span>
              <span className="release-key">{tasks[0].key}</span>
            </div>
            <div className="release-track" role="group" aria-label="Release workflow stages">
              <div className="release-track-line"><i style={{ width: `${positions[0] * 50}%` }} /></div>
              {stages.map((stage, i) => (
                <button
                  type="button"
                  key={stage}
                  className="release-stop"
                  data-reached={i <= positions[0]}
                  aria-pressed={i === positions[0]}
                  onClick={() => move(0, i)}
                >
                  <span aria-hidden="true">
                    {i < positions[0] || (i === 2 && positions[0] === 2) ? <Check size={13} /> : <i />}
                  </span>
                  {stage}
                </button>
              ))}
            </div>
            <div className="release-ticket">
              <div className="release-ticket-body" key={positions[0]}>
                <span className="release-state">{stages[positions[0]]}</span>
                <h2>{tasks[0].title}</h2>
              </div>
              <button
                type="button"
                onClick={() => move(0)}
                aria-label={`${tasks[0].title}: ${["start work", "complete work", "reopen issue"][positions[0]]}`}
              >
                {["Start work", "Mark done", "Reopen issue"][positions[0]]}
                {positions[0] === 2 ? <RotateCcw size={15} aria-hidden="true" /> : <ArrowRight size={15} aria-hidden="true" />}
              </button>
            </div>
          </div>
        </section>

        <section ref={demo} id="demo" className="board-surface launch-demo" aria-label="Interactive sample board">
          <div className="demo-chrome">
            <div className="demo-dots" aria-hidden="true"><i /><i /><i /></div>
            <span className="demo-chrome-path">kanbrix.local / release-board</span>
          </div>
          <div className="demo-title">
            <div>
              <h2>Release board</h2>
              <p>Interactive preview synced with the hero workflow above.</p>
            </div>
            <div className="demo-tools">
              <button type="button" aria-pressed={!list} onClick={() => changeView(false)}>
                <Columns3 size={15} aria-hidden="true" />Board
              </button>
              <button type="button" aria-pressed={list} onClick={() => changeView(true)}>
                <List size={15} aria-hidden="true" />List
              </button>
              <button type="button" onClick={share}>
                <Share2 size={15} aria-hidden="true" />Share
              </button>
            </div>
          </div>
          <div className="demo-progress">
            <Check size={14} aria-hidden="true" />
            <span>{done} of {tasks.length} issues done</span>
            <progress className="sr-only" aria-label="Demo completion" value={done} max={tasks.length} />
            <span className="demo-meter" aria-hidden="true">
              <span style={{ transform: `scaleX(${done / tasks.length})` }} />
            </span>
          </div>
          <p className="demo-help">Drag an issue by its title, or use its action button to change status.</p>
          <Board positions={positions} list={list} move={move} />
          <p className="demo-notice" role="status">{notice}</p>
          {shareUrl && (
            <input
              aria-label="Shareable demo link"
              value={shareUrl}
              readOnly
              onFocus={e => e.target.select()}
            />
          )}
        </section>

        <section id="features" className="launch-section" aria-labelledby="features-heading">
          <div className="launch-section-head">
            <h2 id="features-heading">Project planning and development tools</h2>
            <p>Everything your engineering team needs in one coherent workspace—without per-seat bloat.</p>
          </div>

          <div className="launch-spotlights">
            {featuredCapabilities.map(({ icon: Icon, ...feature }) => (
              <article key={feature.title} className="launch-spotlight">
                <div className="launch-spotlight-icon" aria-hidden="true">
                  <Icon size={20} />
                </div>
                <h3>{feature.title}</h3>
                <p>{feature.body}</p>
                {feature.details && (
                  <ul>
                    {feature.details.map(detail => <li key={detail}>{detail}</li>)}
                  </ul>
                )}
                {feature.guide && (
                  <a className="launch-feature-link" href={feature.guide.href}>
                    {feature.guide.label}
                    <ArrowRight size={15} aria-hidden="true" />
                  </a>
                )}
              </article>
            ))}
          </div>

          <div className="launch-specs-grid">
            {coreCapabilities.map(({ icon: Icon, ...feature }) => (
              <article key={feature.title} className="launch-spec-item">
                <h3>
                  <Icon size={18} aria-hidden="true" />
                  <span>{feature.title}</span>
                </h3>
                <p>{feature.body}</p>
              </article>
            ))}
          </div>
        </section>

        <section id="self-host" className="launch-section" aria-labelledby="self-host-heading">
          <div className="launch-deploy">
            <div className="launch-deploy-copy">
              <h2 id="self-host-heading">Up and running in one command.</h2>
              <p>
                Clone the repository, start Docker Compose, and open your workspace on port 5173.
                Back up to local storage, S3, Google Drive, or OneDrive whenever you need.
              </p>
              <dl className="launch-arch-list">
                {ARCHITECTURE_SPECS.map(spec => (
                  <div key={spec.label}>
                    <dt>{spec.label}</dt>
                    <dd>{spec.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="launch-terminal">
              <div className="launch-terminal-bar">
                <span>docker-compose.yml</span>
                <button type="button" onClick={() => void copyQuickstart()}>
                  {copiedCmd ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                  <span>{copiedCmd ? "Copied" : "Copy"}</span>
                </button>
              </div>
              <pre><code>{dockerQuickstart}</code></pre>
            </div>
          </div>
        </section>

        <section id="faq" className="launch-section launch-faq-layout" aria-labelledby="faq-heading">
          <div className="launch-faq-intro">
            <h2 id="faq-heading">Frequently asked questions</h2>
            <p>Practical answers on hosting, workflows, mentions, and connecting coding agents.</p>
          </div>
          <div className="launch-faq">
            {LANDING_FAQS.map((item) => (
              <details key={item.question} className="launch-faq-item">
                <summary>
                  <span>{item.question}</span>
                  <ChevronDown size={18} aria-hidden="true" />
                </summary>
                <p>{item.answer}</p>
              </details>
            ))}
          </div>
        </section>
      </main>

      <footer className="launch-footer">
        <div className="launch-footer-inner">
          <div className="launch-footer-brand">
            <img src={`${import.meta.env.BASE_URL}kanbrix.svg`} width="24" height="24" alt="" />
            <span>Kanbrix v{stableVersion}</span>
          </div>
          <div className="launch-footer-links">
            <a href="https://github.com/toozuuu/kanbrix" target="_blank" rel="noopener noreferrer">
              Kanbrix source code on GitHub
            </a>
            <a href="https://buymeacoffee.com/toozuuu" target="_blank" rel="noopener noreferrer">
              Buy Me a Coffee
            </a>
            {marketingOnly && (
              <>
                <a href={`${import.meta.env.BASE_URL}install/`}>Install with Docker</a>
                <a href={`${import.meta.env.BASE_URL}import-from-jira/`}>Import from Jira</a>
              </>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
}
