import { Modal } from "../ui/Modal";
import { useEffect, useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Search, Kanban, List, Calendar, CalendarRange, BarChart3, FileText, ListTodo, FolderKanban, Users, Settings, ArrowRight, Moon, Sun, Monitor } from "lucide-react";
import { useWorkspace } from "../../context/WorkspaceContext";
import { useTheme } from "../../context/ThemeContext";
import {request} from "../../lib/api";
import { issuePath } from "../../lib/issueLinks";
import type { Issue } from "../../types";

interface CommandPaletteProps {
  onToggle: () => void;
  isOpen: boolean;
  onClose: () => void;
}

export function CommandPalette({ isOpen, onClose, onToggle }: CommandPaletteProps) {
    const [query, setQuery] = useState("");
  const [issues, setIssues] = useState<Pick<Issue,"id"|"project_id"|"identifier"|"title">[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const navigate = useNavigate();
  const { currentWorkspace,projects,setCurrentProject } = useWorkspace();
  const { theme, setTheme } = useTheme();
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        if (!isOpen && document.querySelector("dialog[open]")) return;
        setQuery("");
        onToggle();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onToggle]);

  const workspaceId = currentWorkspace?.id;
  useEffect(() => {
    if (!isOpen || !workspaceId) {
      setIsLoading(false);
      setIssues([]);
      return;
    }

    const term = query.trim();
    if (term.length === 0) {
      setIsLoading(false);
      setIssues([]);
      return;
    }

    const keyMatch = term.match(/^([A-Za-z]+[-\s]?)(\d+)$/);
    const exactKey = keyMatch
      ? `${keyMatch[1].replace(/[-\s]/g, "").toUpperCase()}-${keyMatch[2]}`
      : term.toUpperCase();

    setIssues([]);

    let current = true;
    const timer = setTimeout(async () => {
      try {
        setIsLoading(true);
        const searchTerm = keyMatch ? exactKey : term;
        const results = await request<typeof issues>(`/workspaces/${workspaceId}/search?q=${encodeURIComponent(searchTerm)}`);
        if (!current) return;
        const exactIssue = results.find(issue => issue.identifier.toUpperCase() === exactKey);
        const project = exactIssue && projects.find(project => project.id === exactIssue.project_id);
        if (exactIssue && project) {
          setCurrentProject(project);
          navigate(issuePath(exactIssue.id));
          onClose();
        } else {
          setIssues(results.slice(0, 8));
        }
      } catch (e) {
        console.error(e);
      } finally {
        if (current) setIsLoading(false);
      }
    }, 200);

    return () => { current = false; clearTimeout(timer); };
  }, [query, isOpen, workspaceId, projects, setCurrentProject, navigate, onClose]);

  useEffect(() => {
    if (isOpen && inputRef.current) {
      inputRef.current.focus();
      setQuery("");
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const term = query.trim().toLowerCase();
  const quickLinks: Array<{ label: string; icon: typeof Kanban; action: () => void; key: string }> = [
    { key: "view-board", label: "Go to Board View", icon: Kanban, action: () => navigate("/kanban?view=board") },
    { key: "view-list", label: "Go to List View", icon: List, action: () => navigate("/kanban?view=list") },
    { key: "view-timeline", label: "Go to Timeline View", icon: CalendarRange, action: () => navigate("/kanban?view=timeline") },
    { key: "view-calendar", label: "Go to Calendar View", icon: Calendar, action: () => navigate("/kanban?view=calendar") },
    { key: "view-summary", label: "Go to Summary View", icon: BarChart3, action: () => navigate("/kanban?view=summary") },
    { key: "nav-backlog", label: "Go to Backlog & Sprints", icon: ListTodo, action: () => navigate("/backlog") },
    { key: "nav-docs", label: "Go to Project Docs", icon: FileText, action: () => navigate("/docs") },
    { key: "nav-my-work", label: "Go to My Work", icon: ListTodo, action: () => navigate("/my-work") },
    { key: "nav-projects", label: "Go to Projects", icon: FolderKanban, action: () => navigate("/projects") },
    { key: "nav-members", label: "Manage Team Members", icon: Users, action: () => navigate("/members") },
    ...(theme !== "dark" ? [{ key: "theme-dark", label: "Switch to Dark Theme", icon: Moon, action: () => setTheme("dark") }] : []),
    ...(theme !== "light" ? [{ key: "theme-light", label: "Switch to Light Theme", icon: Sun, action: () => setTheme("light") }] : []),
    ...(theme !== "system" ? [{ key: "theme-system", label: "Use System Theme", icon: Monitor, action: () => setTheme("system") }] : []),
    ...["Branding", "Calendar", "Issue forms", "Templates", "Permissions", "History"].map(section => ({
      key: `settings-${section}`,
      label: `Settings / ${section}`,
      icon: Settings,
      action: () => navigate(`/settings?section=${encodeURIComponent(section)}`),
    })),
    { key: "nav-settings", label: "Workspace Settings", icon: Settings, action: () => navigate("/settings") },
  ].filter(item => item.label.toLowerCase().includes(term));

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={"Search workspace"} maxWidth="xl">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: handles arrow-key navigation across search results */}
        <div onKeyDown={event => {
          if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) return;
          const buttons = Array.from(resultsRef.current?.querySelectorAll("button") ?? []);
          if (!buttons.length) return;
          if (event.key === "Enter") {
            if (event.target === inputRef.current) { event.preventDefault(); buttons[0].click(); }
            return;
          }
          event.preventDefault();
          const index = buttons.indexOf(event.target as HTMLButtonElement);
          const next = event.key === "ArrowDown" ? index + 1 : index < 0 ? buttons.length - 1 : index - 1;
          buttons[(next + buttons.length) % buttons.length].focus();
        }}>
        {/* Search Input */}
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            ref={inputRef}
            aria-label={"Search workspace"}
            type="text"
            placeholder={"Type a command or search issues..."}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full rounded-lg border border-input pl-10 pr-3 text-sm text-foreground placeholder:text-muted-foreground "
          />
        </div>

        {/* Results Body */}
        <div ref={resultsRef} className="mt-3 max-h-[min(24rem,50dvh)] overflow-y-auto overscroll-contain pr-1">
          {/* Issue Results */}
          {issues.length > 0 && (
            <div className="mb-2">
              <div className="px-2 py-1 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                Issues ({issues.length})
              </div>
              {issues.map((issue) => {
                const project = projects.find(p => p.id === issue.project_id);
                if (!project) return null;
                return (
                  <button
                    type="button"
                    key={issue.id}
                    onClick={() => {
                      setCurrentProject(project);
                      navigate(issuePath(issue.id));
                      onClose();
                    }}
                    className="group flex min-h-10 w-full items-center justify-between rounded-lg px-3 text-left hover:bg-accent focus-visible:bg-accent"
                  >
                    <div className="flex items-center gap-2.5 truncate">
                      <span className="font-mono text-xs font-semibold text-primary shrink-0">
                        {issue.identifier}
                      </span>
                      <span className="text-sm text-foreground truncate font-medium">
                        {issue.title}
                      </span>
                    </div>
                    <ArrowRight className="h-3.5 w-3.5 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
                  </button>
                );
              })}
            </div>
          )}

          {/* Quick Actions & Navigation */}
          {quickLinks.length>0 && (
            <div>
              <div className="px-2 py-1 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                {"Quick Navigation"}
              </div>
              {quickLinks.map((link) => (
                <button
                  type="button"
                  key={link.key}
                  onClick={() => {
                    onClose();
                    link.action();
                  }}
                  className="group flex min-h-10 items-center gap-3 w-full px-3 rounded-lg hover:bg-accent focus-visible:bg-accent text-left transition-colors text-sm font-medium text-foreground"
                >
                  <link.icon aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="flex-1">{link.label}</span>
                  <ArrowRight aria-hidden="true" className="h-4 w-4 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
                </button>
              ))}
            </div>
          )}

          {query.trim().length > 0 && issues.length === 0 && !quickLinks.length && !isLoading && (
            <div className="py-8 text-center text-xs text-muted-foreground">
              No issues found matching "{query}"
            </div>
          )}
        </div>
        </div>
    </Modal>
  );
}
