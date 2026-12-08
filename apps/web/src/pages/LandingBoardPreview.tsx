import {
  BarChart3,
  Bell,
  Briefcase,
  Calendar,
  CalendarRange,
  Check,
  CheckSquare,
  ChevronDown,
  FileText,
  FolderKanban,
  HelpCircle,
  Kanban as KanbanIcon,
  Laptop,
  Layers3,
  LayoutDashboard,
  List,
  ListTodo,
  ListTree,
  LogOut,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Rocket,
  Rows3,
  Search,
  Settings,
  Share2,
  SlidersHorizontal,
  Sun,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { type ComponentType, type RefObject, useEffect, useRef, useState } from "react";
import type { BoardDensity } from "../components/kanban/IssueCard";
import { Avatar } from "../components/ui/Avatar";
import { Button } from "../components/ui/Button";
import { SelectBox } from "../components/ui/SelectBox";
import { cn } from "../lib/utils";
import {
  type BoardProps,
  type DemoGroupBy,
  demoMembers,
  stages,
  tasks,
} from "./DemoBoard";

interface LandingBoardPreviewProps {
  demoRef: RefObject<HTMLElement>;
  Board: ComponentType<BoardProps>;
  positions: number[];
  list: boolean;
  done: number;
  notice: string;
  shareUrl: string;
  onChangeView: (list: boolean) => void;
  onMove: (index: number, next?: number) => void;
  onShare: () => void;
}

const SIDEBAR_GROUPS = [
  {
    label: "Project views",
    items: [
      { label: "Dashboard", icon: LayoutDashboard, active: false },
      { label: "Board", icon: KanbanIcon, active: true },
      { label: "Backlog & sprints", icon: ListTodo, active: false },
      { label: "Docs", icon: FileText, active: false },
    ],
  },
  {
    label: "Workspace",
    items: [
      { label: "My Work", icon: UserCheck, active: false },
      { label: "Portfolio", icon: Briefcase, active: false },
      { label: "Projects", icon: FolderKanban, active: false },
      { label: "Team members", icon: Users, active: false },
      { label: "Settings", icon: Settings, active: false },
    ],
  },
] as const;

export function LandingBoardPreview({
  demoRef,
  Board,
  positions,
  list,
  done,
  notice,
  shareUrl,
  onChangeView,
  onMove,
  onShare,
}: LandingBoardPreviewProps) {
  const [demoTheme, setDemoTheme] = useState<"dark" | "light" | "system">("dark");
  const [pageDark, setPageDark] = useState<boolean>(() =>
    typeof document !== "undefined" ? document.documentElement.classList.contains("dark") : false,
  );
  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    const root = document.documentElement;
    const sync = () => setPageDark(root.classList.contains("dark"));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  const resolvedDark = demoTheme === "dark" || (demoTheme === "system" && pageDark);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [density, setDensity] = useState<BoardDensity>("comfortable");
  const [groupBy, setGroupBy] = useState<DemoGroupBy>("none");
  const [filterQuery, setFilterQuery] = useState("");
  const [assigneeFilter, setAssigneeFilter] = useState<string | null>(null);
  const [priorityFilter, setPriorityFilter] = useState<string | null>(null);
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const filterInputRef = useRef<HTMLInputElement>(null);

  const toggleSelectKey = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const moveSelectedTo = (stageIndex: number) => {
    tasks.forEach((task, index) => {
      if (selectedKeys.has(task.key) && positions[index] !== stageIndex) {
        onMove(index, stageIndex);
      }
    });
    setSelectedKeys(new Set());
  };

  const hasActiveFilters = Boolean(
    filterQuery || assigneeFilter || priorityFilter || flaggedOnly,
  );

  return (
    <section
      ref={demoRef}
      id="demo"
      aria-label="Interactive sample board"
      className={cn(
        "launch-demo overflow-hidden rounded-2xl border border-border shadow-2xl",
        resolvedDark ? "dark demo-theme-dark" : "demo-theme-light",
      )}
    >
      <div className="flex flex-col bg-background text-foreground">
        {/* Authentic Top Workspace Header (mirrors Header.tsx) */}
        <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border/75 bg-card px-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex items-center gap-2 pr-2">
              <img
                src={`${import.meta.env.BASE_URL}kanbrix.svg`}
                width="22"
                height="22"
                alt=""
                aria-hidden="true"
              />
              <span className="text-sm font-bold tracking-tight text-foreground">Kanbrix</span>
            </div>
            <div className="hidden h-5 w-px bg-border sm:block" aria-hidden="true" />
            <div className="hidden min-w-0 items-center gap-2 sm:flex">
              <div className="leading-tight">
                <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  Acme
                </div>
                <div className="text-xs font-semibold text-foreground">Release board</div>
              </div>
              <span className="rounded border border-border bg-secondary/60 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                REL
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => filterInputRef.current?.focus()}
              className="hidden h-8 w-52 items-center justify-between rounded-lg border border-border bg-background/80 px-2.5 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground md:flex"
            >
              <span className="inline-flex items-center gap-2">
                <Search size={13} aria-hidden="true" />
                Search issues…
              </span>
              <kbd className="rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px]">
                /
              </kbd>
            </button>
            <span
              aria-hidden="true"
              className="relative grid h-8 w-8 place-items-center rounded-md text-muted-foreground"
            >
              <Bell size={15} />
              <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-primary" />
            </span>
            <span
              aria-hidden="true"
              className="hidden h-8 w-8 place-items-center rounded-md text-muted-foreground sm:grid"
            >
              <HelpCircle size={15} />
            </span>
          </div>
        </div>

        {/* Authentic Workspace Shell: Sidebar + Real KanbanPage Canvas */}
        <div className="flex min-w-0 flex-1">
          {/* Left Workspace Sidebar (mirrors Sidebar.tsx) */}
          <aside
            aria-label="Preview workspace navigation"
            className={cn(
              "hidden shrink-0 flex-col border-r border-border/75 bg-[hsl(var(--nav-surface))] transition-all lg:flex",
              sidebarCollapsed ? "w-14" : "w-56",
            )}
          >
            <div
              className={cn(
                "flex items-center gap-2 border-b border-border p-2",
                sidebarCollapsed && "justify-center",
              )}
            >
              {!sidebarCollapsed && (
                <div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 py-1">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-foreground text-xs font-bold text-background">
                    A
                  </span>
                  <div className="min-w-0 flex-1 leading-tight">
                    <div className="text-[10px] text-muted-foreground">Workspace</div>
                    <div className="truncate text-xs font-semibold text-foreground">Acme</div>
                  </div>
                  <ChevronDown size={13} className="text-muted-foreground" aria-hidden="true" />
                </div>
              )}
              <button
                type="button"
                onClick={() => setSidebarCollapsed((c) => !c)}
                title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
                aria-label={sidebarCollapsed ? "Expand preview sidebar" : "Collapse preview sidebar"}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                {sidebarCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
              </button>
            </div>

            {!sidebarCollapsed && (
              <div className="border-b border-border px-3 py-2.5">
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                  <Layers3 size={12} aria-hidden="true" />
                  <span>Active project</span>
                  <span className="rounded border border-border px-1 py-0.2 font-mono text-[10px]">
                    REL
                  </span>
                </div>
                <div className="flex items-center justify-between rounded-md border border-input bg-card px-2.5 py-1.5 text-xs font-medium text-foreground">
                  <span className="truncate">Release board</span>
                  <ChevronDown size={13} className="text-muted-foreground" aria-hidden="true" />
                </div>
              </div>
            )}

            <div className="flex-1 space-y-4 px-2 py-3">
              {SIDEBAR_GROUPS.map((group, groupIdx) => (
                <div
                  key={group.label}
                  className={cn("space-y-0.5", groupIdx > 0 && "border-t border-border pt-3")}
                >
                  {!sidebarCollapsed && (
                    <div className="mb-1.5 px-2.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      {group.label}
                    </div>
                  )}
                  {group.items.map(({ label, icon: Icon, active }) => (
                    <div
                      key={label}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "relative flex min-h-8 items-center gap-2.5 rounded-lg text-xs font-medium",
                        sidebarCollapsed ? "justify-center" : "px-2.5",
                        active
                          ? "bg-primary/12 font-semibold text-primary shadow-sm before:absolute before:bottom-1.5 before:left-0 before:top-1.5 before:w-1 before:rounded-r-full before:bg-primary"
                          : "text-muted-foreground",
                      )}
                    >
                      <Icon size={15} aria-hidden="true" />
                      {!sidebarCollapsed && <span>{label}</span>}
                    </div>
                  ))}
                </div>
              ))}
            </div>

            <div className="space-y-2.5 border-t border-border p-2">
              {!sidebarCollapsed && (
                <div
                  className="flex rounded-lg bg-secondary p-0.5"
                  role="group"
                  aria-label="Preview board theme"
                >
                  {(
                    [
                      { value: "light", label: "Light", icon: Sun },
                      { value: "dark", label: "Dark", icon: Moon },
                      { value: "system", label: "System", icon: Laptop },
                    ] as const
                  ).map(({ value, label, icon: Icon }) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={demoTheme === value}
                      onClick={() => setDemoTheme(value)}
                      className="flex flex-1 items-center justify-center gap-1 rounded-md py-1.5 text-[11px] font-medium text-muted-foreground transition-colors aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm"
                    >
                      <Icon size={11} aria-hidden="true" />
                      {label}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex items-center justify-center gap-2 px-1 py-0.5">
                <Avatar name="Alex Chen" size="sm" className="h-7 w-7 text-[10px]" />
                {!sidebarCollapsed && (
                  <>
                    <div className="min-w-0 flex-1 leading-tight">
                      <div className="truncate text-xs font-semibold text-foreground">
                        Alex Chen
                      </div>
                      <div className="truncate text-[10px] text-muted-foreground">
                        alex@kanbrix.local
                      </div>
                    </div>
                    <LogOut size={13} className="text-muted-foreground" aria-hidden="true" />
                  </>
                )}
              </div>
            </div>
          </aside>

          {/* Main KanbanPage Workspace Canvas */}
          <div className="min-w-0 flex-1 space-y-3.5 bg-background p-4 sm:p-5">
            {/* Row 1: Project Title + Presence + Board Switcher + Select + New Issue */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-mono text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  REL
                </div>
                <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
                  Release board
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div
                  className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-card px-2 py-1 text-xs"
                  title="3 teammates active on this board"
                >
                  <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
                  <div className="flex items-center -space-x-1.5">
                    {demoMembers.map((m) => (
                      <Avatar
                        key={m.id}
                        name={m.name}
                        size="xs"
                        className="h-5 w-5 text-[9px] ring-2 ring-card"
                      />
                    ))}
                  </div>
                  <span className="hidden text-[11px] font-medium text-foreground sm:inline">
                    3 online
                  </span>
                </div>

                <span className="hidden h-8 items-center gap-1.5 rounded-md border border-input bg-card px-2.5 text-xs font-medium text-foreground sm:inline-flex">
                  Board (default)
                  <ChevronDown size={13} className="text-muted-foreground" aria-hidden="true" />
                </span>

                <Button
                  type="button"
                  size="sm"
                  variant={bulkMode ? "secondary" : "outline"}
                  aria-pressed={bulkMode}
                  onClick={() => {
                    setBulkMode((active) => {
                      if (active) setSelectedKeys(new Set());
                      return !active;
                    });
                  }}
                  className="h-8 gap-1.5 text-xs"
                >
                  <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{bulkMode ? "Done selecting" : "Select"}</span>
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={onShare}
                  className="h-8 gap-1.5 text-xs"
                >
                  <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Share</span>
                </Button>

                <Button
                  type="button"
                  size="sm"
                  onClick={() => onMove(0)}
                  className="h-8 gap-1.5 text-xs"
                  title="Advance the release ticket"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>New Issue</span>
                </Button>
              </div>
            </div>

            {/* Row 2: Project Views Bar + Density & Swimlanes (mirrors KanbanPage.tsx lines 745-845) */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div
                role="group"
                aria-label="Issue view"
                className="inline-flex max-w-full flex-wrap rounded-lg border border-border bg-secondary/40 p-0.5"
              >
                <button
                  type="button"
                  aria-pressed={!list}
                  onClick={() => onChangeView(false)}
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-sm"
                >
                  <KanbanIcon size={14} aria-hidden="true" />
                  <span>Board</span>
                </button>
                <button
                  type="button"
                  aria-pressed={list}
                  onClick={() => onChangeView(true)}
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-sm"
                >
                  <List size={14} aria-hidden="true" />
                  <span>List</span>
                </button>
                <span
                  aria-hidden="true"
                  className="hidden min-h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground/70 sm:inline-flex"
                >
                  <CalendarRange size={14} />
                  Timeline
                </span>
                <span
                  aria-hidden="true"
                  className="hidden min-h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground/70 md:inline-flex"
                >
                  <Calendar size={14} />
                  Calendar
                </span>
                <span
                  aria-hidden="true"
                  className="hidden min-h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground/70 xl:inline-flex"
                >
                  <BarChart3 size={14} />
                  Summary
                </span>
              </div>

              <div
                className="hidden items-center gap-1 text-xs text-muted-foreground xl:flex"
                aria-hidden="true"
              >
                <span className="inline-flex items-center gap-1 rounded-md px-2 py-1">
                  <ListTree size={13} /> Backlog
                </span>
                <span className="inline-flex items-center gap-1 rounded-md px-2 py-1">
                  <LayoutDashboard size={13} /> Dashboard
                </span>
                <span className="inline-flex items-center gap-1 rounded-md px-2 py-1">
                  <FileText size={13} /> Docs
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
                <div className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs text-muted-foreground">
                  <Rocket size={13} className="text-primary" aria-hidden="true" />
                  <span className="font-medium text-foreground">Release</span>
                  <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-primary">
                    {done}
                  </span>
                </div>

                {!list && (
                  <>
                    <button
                      type="button"
                      aria-pressed={density === "compact"}
                      onClick={() =>
                        setDensity((d) => (d === "compact" ? "comfortable" : "compact"))
                      }
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
                    >
                      <Rows3 size={13} aria-hidden="true" />
                      {density === "compact" ? "Compact" : "Comfortable"}
                    </button>

                    <SelectBox
                      aria-label="Swimlane grouping"
                      value={groupBy}
                      onChange={(e) => setGroupBy(e.target.value as DemoGroupBy)}
                      className="h-8 text-xs"
                    >
                      <option value="none">No swimlanes</option>
                      <option value="priority">Group by Priority</option>
                      <option value="assignee">Group by Assignee</option>
                    </SelectBox>
                  </>
                )}
              </div>
            </div>

            {/* Row 3: Authentic FilterBar + MemberAvatarFilter + Live Completion Meter */}
            <div className="rounded-xl border border-border/75 bg-card/80 p-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[13rem] flex-1 max-w-md">
                  <Search
                    size={13}
                    aria-hidden="true"
                    className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                  />
                  <input
                    ref={filterInputRef}
                    type="search"
                    aria-label="Filter demo issues"
                    value={filterQuery}
                    onChange={(e) => setFilterQuery(e.target.value)}
                    placeholder="Filter… e.g. assignee:me priority:high status:!done"
                    className="h-8 w-full rounded-md border border-input bg-background pl-8 pr-7 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                  />
                  {filterQuery && (
                    <button
                      type="button"
                      aria-label="Clear filter"
                      onClick={() => setFilterQuery("")}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  )}
                </div>

                <SelectBox
                  aria-label="Filter by assignee dropdown"
                  value={assigneeFilter ?? ""}
                  onChange={(e) => setAssigneeFilter(e.target.value || null)}
                  className="h-8 text-xs"
                >
                  <option value="">All assignees</option>
                  {demoMembers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </SelectBox>

                <div
                  className="flex items-center -space-x-1"
                  role="group"
                  aria-label="Filter by assignee"
                >
                  {demoMembers.map((member) => {
                    const selected = assigneeFilter === member.id;
                    return (
                      <button
                        key={member.id}
                        type="button"
                        aria-pressed={selected}
                        title={`Filter by ${member.name}`}
                        onClick={() =>
                          setAssigneeFilter((cur) => (cur === member.id ? null : member.id))
                        }
                        className={cn(
                          "rounded-full p-0.5 transition-all",
                          selected
                            ? "z-10 ring-2 ring-primary ring-offset-1 ring-offset-card"
                            : "opacity-85 hover:z-10 hover:opacity-100",
                        )}
                      >
                        <Avatar name={member.name} size="sm" className="h-6 w-6 text-[10px]" />
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  aria-pressed={moreFiltersOpen}
                  onClick={() => setMoreFiltersOpen((open) => !open)}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors",
                    moreFiltersOpen || priorityFilter || flaggedOnly
                      ? "border-primary/40 bg-primary/10 text-primary"
                      : "border-input bg-background text-foreground hover:bg-accent",
                  )}
                >
                  <SlidersHorizontal size={13} aria-hidden="true" />
                  More filters
                </button>

                <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
                  <Check size={13} className="text-emerald-500" aria-hidden="true" />
                  <span className="tabular-nums font-medium">
                    {done} of {tasks.length} done
                  </span>
                  <progress
                    className="sr-only"
                    aria-label="Demo completion"
                    value={done}
                    max={tasks.length}
                  />
                  <span className="demo-meter" aria-hidden="true">
                    <span style={{ transform: `scaleX(${done / tasks.length})` }} />
                  </span>
                </div>
              </div>

              {(moreFiltersOpen || hasActiveFilters) && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2 text-xs">
                  <span className="text-[11px] font-medium text-muted-foreground">Priority:</span>
                  {(["Urgent", "High", "Medium"] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      aria-pressed={priorityFilter === p}
                      onClick={() => setPriorityFilter((cur) => (cur === p ? null : p))}
                      className={cn(
                        "rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors",
                        priorityFilter === p
                          ? "border-primary bg-primary/15 text-primary"
                          : "border-border bg-background text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {p}
                    </button>
                  ))}
                  <button
                    type="button"
                    aria-pressed={flaggedOnly}
                    onClick={() => setFlaggedOnly((f) => !f)}
                    className={cn(
                      "rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors",
                      flaggedOnly
                        ? "border-amber-500/50 bg-amber-500/15 text-amber-600 dark:text-amber-300"
                        : "border-border bg-background text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Flagged
                  </button>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={() => {
                        setFilterQuery("");
                        setAssigneeFilter(null);
                        setPriorityFilter(null);
                        setFlaggedOnly(false);
                      }}
                      className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      <X size={12} aria-hidden="true" /> Reset filters
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Bulk Action Bar (mirrors KanbanPage bulk selection bar) */}
            {bulkMode && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-xs">
                <span className="font-medium text-foreground">
                  {selectedKeys.size === 0
                    ? "Check issues to move them together"
                    : `${selectedKeys.size} issue${selectedKeys.size === 1 ? "" : "s"} selected`}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {stages.map((label, s) => (
                    <button
                      key={label}
                      type="button"
                      disabled={selectedKeys.size === 0}
                      onClick={() => moveSelectedTo(s)}
                      className="rounded-md border border-border bg-card px-2 py-1 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-40"
                    >
                      Move to {label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Real Board Canvas */}
            <Board
              positions={positions}
              list={list}
              density={density}
              groupBy={groupBy}
              filterQuery={filterQuery}
              assigneeFilter={assigneeFilter}
              priorityFilter={priorityFilter}
              flaggedOnly={flaggedOnly}
              bulkMode={bulkMode}
              selectedKeys={selectedKeys}
              onToggleSelect={toggleSelectKey}
              move={onMove}
            />

            {(notice || shareUrl) && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5 text-xs text-muted-foreground">
                <p role="status">{notice}</p>
                {shareUrl && (
                  <input
                    className="h-7 min-w-[16rem] rounded border border-border bg-card px-2 font-mono text-xs text-foreground"
                    aria-label="Shareable demo link"
                    value={shareUrl}
                    readOnly
                    onFocus={(e) => e.target.select()}
                  />
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
