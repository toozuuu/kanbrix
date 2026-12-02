import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { DemoBoard, initial, stages, tasks, type BoardProps } from "./DemoBoard";
import type { ComponentType } from "react";
import { Link } from "react-router-dom";
import {
  ArrowDown, ArrowRight, Check, ChevronDown, ClipboardList, Columns3, FileText,
  GitBranch, List, RotateCcw, Server, Share2, SlidersHorizontal, Terminal,
} from "lucide-react";
import { useDocumentMeta } from "../lib/useDocumentMeta";
import { version as featuredVersion } from "../../package.json";
import "./landing.css";

const stableVersion = "1.1.0";

export const LANDING_DESCRIPTION =
  "Self-host Kanbrix, an open-source Jira alternative with Kanban and Scrum boards, project docs, built-in time tracking, and an MCP connector.";

export const LANDING_FEATURES = [
  {
    icon: FileText,
    title: "Project docs and @mentions",
    body: "Write release notes, decisions, and handoffs in the same project as your issues.",
    details: [
      "Share documents with a direct link and revisit earlier versions.",
      "Mention a teammate in a doc, issue description, or comment. The notification opens the item where you mentioned them.",
      "Embed Mermaid diagrams in Markdown docs with a mermaid fenced code block.",
    ],
  },
  {
    icon: Terminal,
    title: "Development tools and MCP",
    body: "Start development and track time from the ticket.",
    details: [
      "Copy ticket context for your coding tool or Git commands for a branch or commit.",
      "Use the local MCP connector to read tickets, create follow-up issues, and post progress from your coding assistant.",
      "Run a built-in timer and review logged time alongside estimates and story points.",
      "Check the ticket’s automation history for recent events and their outcomes.",
    ],
    guide: {
      href: "https://github.com/toozuuu/kanbrix/blob/main/docs/MCP.md",
      label: "Set up the MCP connector",
    },
  },
  {
    icon: Columns3,
    title: "Kanban and Scrum boards",
    body: "Start with a Kanban or Scrum template, customize workflow columns, and use backlog, sprint planning, and reports as your team needs them.",
  },
  {
    icon: ClipboardList,
    title: "My Work",
    body: "See your open assignments across projects in one workspace, with their status and due date.",
  },
  {
    icon: SlidersHorizontal,
    title: "Issue forms and custom fields",
    body: "Set required fields, issue types, and priorities across your workspace, with overrides for individual projects.",
  },
  {
    icon: Server,
    title: "Self-hosted with Docker",
    body: "Run Kanbrix on your infrastructure with Docker Compose, a Rust API, and PostgreSQL.",
  },
];

export const LANDING_FAQS = [
  {
    question: "Is Kanbrix a free, open-source Jira alternative?",
    answer:
      "Yes. Kanbrix is open-source issue tracking and project management software you can self-host for free on your own servers or Docker.",
  },
  {
    question: "How do teams self-host Kanbrix?",
    answer:
      "Deploy Kanbrix with Docker Compose or run the Rust API binary with PostgreSQL and the React frontend behind your reverse proxy.",
  },
  {
    question: "Does Kanbrix support Kanban boards, sprints, and custom workflows?",
    answer:
      "Yes. Start with a Kanban or Scrum template and customize your columns and transitions. Use the backlog, sprint planning, and reports to track your team’s work.",
  },
  {
    question: "Where can I mention teammates?",
    answer:
      "Type @ in a ticket description, comment, or project doc to mention a teammate. They get an in-app notification that opens the corresponding ticket, comment, or document.",
  },
  {
    question: "Which coding assistants can connect through MCP?",
    answer:
      "The local Model Context Protocol (MCP) connector works with Cursor, GitHub Copilot Chat in VS Code, and Claude Code. It connects to one configured Kanbrix workspace and follows the permissions of its account.",
  },
  {
    question: "Can I track time without a separate app?",
    answer:
      "Yes. Start and stop the built-in timer on a ticket. Kanbrix saves the time entry and shows the ticket’s total logged time.",
  },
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
    setNotice(tasks[index].title + " moved to " + stages[next]);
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
    try {
      await navigator.clipboard.writeText(url.href);
      setNotice("Board link copied.");
    } catch {
      setShareUrl(url.href);
      setNotice("Select and copy your board link.");
    }
  }
  const done = positions.filter(stage => stage === 2).length;
  return <div className="launch">
    <header className="launch-nav"><Link to="/" className="launch-brand"><img src={import.meta.env.BASE_URL + "kanbrix.svg"} width="36" height="36" alt="Kanbrix logo"/>Kanbrix</Link>
      <nav aria-label="Site"><a href="#features">Features</a><a href="#demo">Live board</a><a href="#faq">FAQ</a>{marketingOnly
        ? <a href="https://github.com/toozuuu/kanbrix">GitHub <ArrowRight size={15}/></a>
        : <Link to="/login">Sign in <ArrowRight size={15}/></Link>}</nav>
    </header>
    <main>
      <section className="launch-hero">
        <div className="launch-copy">
          <h1>Your board.<br/><em>Your rules.</em></h1>
          <p>Plan sprints, track issues, and write project docs in one workspace. Kanbrix is open source and runs on your own infrastructure.</p>
          <div className="launch-actions">{marketingOnly
            ? <a href={import.meta.env.BASE_URL + "install/"}>Install with Docker <ArrowRight size={17}/></a>
            : <Link to="/register">Create an account <ArrowRight size={17}/></Link>}<a href="#demo">Explore the board <ArrowDown size={15}/></a></div>
          <div className="launch-release">
            <a href={`https://github.com/toozuuu/kanbrix/releases/tag/${stableVersion}`}>Stable release v{stableVersion}</a>
            {featuredVersion !== stableVersion && <span>Features shown from v{featuredVersion}</span>}
          </div>
        </div>
        <div className="release-preview">
          <div className="release-heading"><span><GitBranch size={16}/> Release workflow</span><span className="release-key">{tasks[0].key}</span></div>
          <div className="release-track" role="group" aria-label="Release workflow stages">
            <div className="release-track-line"><i style={{width: positions[0] * 50 + "%"}}/></div>
            {stages.map((stage, i) => (
              <button type="button" key={stage} className="release-stop" data-reached={i <= positions[0]}
                aria-pressed={i === positions[0]} onClick={() => move(0, i)}>
                <span aria-hidden="true">{i < positions[0] || (i === 2 && positions[0] === 2) ? <Check size={13}/> : <i/>}</span>
                {stage}
              </button>
            ))}
          </div>
          <div className="release-ticket">
            <div className="release-ticket-body" key={positions[0]}>
              <span className="release-state">{stages[positions[0]]}</span>
              <h2>{tasks[0].title}</h2>
            </div>
            <button type="button" onClick={() => move(0)} aria-label={tasks[0].title + ": " + ["start work","complete work","reopen issue"][positions[0]]}>
              {["Start work","Mark done","Reopen issue"][positions[0]]}
              {positions[0] === 2 ? <RotateCcw size={15}/> : <ArrowRight size={15}/>}
            </button>
          </div>
        </div>
      </section>
      <section ref={demo} id="demo" className="board-surface launch-demo" aria-label="Interactive sample board">
        <div className="demo-title"><div><p>Interactive demo</p><h2>Release board</h2></div>
          <div className="demo-tools">
            <button type="button" aria-pressed={!list} onClick={() => changeView(false)}><Columns3 size={15}/>Board</button>
            <button type="button" aria-pressed={list} onClick={() => changeView(true)}><List size={15}/>List</button>
            <button type="button" onClick={share}><Share2 size={15}/>Share</button>
          </div>
        </div>
        <div className="demo-progress">
          <Check size={14} aria-hidden="true"/>{done} of {tasks.length} issues done
          <progress className="sr-only" aria-label="Demo completion" value={done} max={tasks.length}/>
          <span className="demo-meter" aria-hidden="true"><span style={{ transform: `scaleX(${done / tasks.length})` }}/></span>
        </div>
        <p className="demo-help">Drag an issue by its title, or use its action button to change status.</p>
        <Board positions={positions} list={list} move={move}/>
        <p className="demo-notice" role="status">{notice}</p>
        {shareUrl && <input aria-label="Shareable demo link" value={shareUrl} readOnly onFocus={e => e.target.select()}/>}
      </section>
      <section id="features" className="launch-section" aria-labelledby="features-heading">
        <div className="launch-section-head">
          <h2 id="features-heading">Project planning and development tools</h2>
        </div>
        <div className="launch-features">
          {LANDING_FEATURES.map(({ icon: Icon, ...feature }) => (
            <article key={feature.title} className="launch-feature-card" data-featured={feature.details ? true : undefined}>
              <h3><Icon size={20} aria-hidden="true"/>{feature.title}</h3>
              <p>{feature.body}</p>
              {feature.details && (
                <ul>
                  {feature.details.map(detail => <li key={detail}>{detail}</li>)}
                </ul>
              )}
              {feature.guide && <a className="launch-feature-link" href={feature.guide.href}>{feature.guide.label}<ArrowRight size={15} aria-hidden="true"/></a>}
            </article>
          ))}
        </div>
      </section>
      <section id="faq" className="launch-section" aria-labelledby="faq-heading">
        <div className="launch-section-head">
          <h2 id="faq-heading">Frequently asked questions</h2>
        </div>
        <div className="launch-faq">
          {LANDING_FAQS.map((item) => (
            <details key={item.question} className="launch-faq-item">
              <summary>{item.question}<ChevronDown size={18} aria-hidden="true"/></summary>
              <p>{item.answer}</p>
            </details>
          ))}
        </div>
      </section>
    </main>
    <footer className="launch-footer mx-auto flex max-w-6xl flex-wrap gap-x-5 gap-y-2 px-6 py-8 text-sm">
      <a className="underline underline-offset-4" href="https://github.com/toozuuu/kanbrix" target="_blank" rel="noopener noreferrer">Kanbrix source code on GitHub</a>
      <a className="underline underline-offset-4" href="https://buymeacoffee.com/toozuuu" target="_blank" rel="noopener noreferrer">Buy Me a Coffee</a>
      {marketingOnly && <>
        <a className="underline underline-offset-4" href={import.meta.env.BASE_URL + "install/"}>Install with Docker</a>
        <a className="underline underline-offset-4" href={import.meta.env.BASE_URL + "import-from-jira/"}>Import from Jira</a>
      </>}
    </footer>
  </div>;
}
