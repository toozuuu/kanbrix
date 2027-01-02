import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, CheckCircle2, Clock, Compass, MessageSquarePlus, Search, Sparkles } from "lucide-react";
import { api } from "../lib/api";
import { useToast } from "../components/ui/Toast";
import { ProjectSpinner } from "../components/ui/ProjectSpinner";
import { useDocumentMeta } from "../lib/useDocumentMeta";
import { cn } from "../lib/utils";
import type { PublicRoadmapIssue, PublicRoadmapResponse } from "../types";

const VOTER_STORAGE_KEY = "kanbrix_roadmap_voter_key";

function getOrCreateVoterKey(): string {
  try {
    const existing = localStorage.getItem(VOTER_STORAGE_KEY);
    if (existing && existing.length >= 8) return existing;
    const generated =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
    localStorage.setItem(VOTER_STORAGE_KEY, generated);
    return generated;
  } catch {
    return "anonymous-roadmap-voter";
  }
}

export function PublicRoadmapPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [voterKey] = useState(getOrCreateVoterKey);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [votingIds, setVotingIds] = useState<Record<string, boolean>>({});

  const roadmapQuery = useQuery({
    queryKey: ["public-roadmap", slug, voterKey],
    queryFn: () => api.publicRoadmap.get(slug, voterKey),
    enabled: Boolean(slug),
    retry: false,
  });

  const data = roadmapQuery.data;

  useDocumentMeta({
    title: data ? `${data.title} | Kanbrix` : "Public Roadmap | Kanbrix",
    description: data?.description || "Product roadmap and feature voting powered by Kanbrix.",
    canonicalPath: slug ? `/roadmap/${encodeURIComponent(slug)}` : undefined,
  });

  const filteredIssues = useMemo(() => {
    const list = data?.issues ?? [];
    const q = search.trim().toLowerCase();
    return list.filter((item) => {
      if (typeFilter !== "all" && item.issue_type.toLowerCase() !== typeFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.identifier.toLowerCase().includes(q) ||
        item.status_name.toLowerCase().includes(q)
      );
    });
  }, [data?.issues, search, typeFilter]);

  const columns = useMemo(() => {
    const planned: PublicRoadmapIssue[] = [];
    const inProgress: PublicRoadmapIssue[] = [];
    const shipped: PublicRoadmapIssue[] = [];
    for (const issue of filteredIssues) {
      if (issue.status_category === "Done") shipped.push(issue);
      else if (issue.status_category === "InProgress" || issue.status_category === "InReview")
        inProgress.push(issue);
      else planned.push(issue);
    }
    return [
      {
        key: "planned",
        title: "Planned",
        icon: Compass,
        accent: "text-blue-600 dark:text-blue-400",
        items: planned,
      },
      {
        key: "in_progress",
        title: "In Progress",
        icon: Clock,
        accent: "text-amber-600 dark:text-amber-400",
        items: inProgress,
      },
      {
        key: "shipped",
        title: "Shipped",
        icon: CheckCircle2,
        accent: "text-emerald-600 dark:text-emerald-400",
        items: shipped,
      },
    ];
  }, [filteredIssues]);

  const handleToggleVote = async (issue: PublicRoadmapIssue) => {
    if (votingIds[issue.id]) return;
    setVotingIds((prev) => ({ ...prev, [issue.id]: true }));
    try {
      const res = await api.publicRoadmap.toggleVote(slug, issue.id, voterKey);
      queryClient.setQueryData<PublicRoadmapResponse>(
        ["public-roadmap", slug, voterKey],
        (prev) =>
          prev
            ? {
                ...prev,
                issues: prev.issues.map((item) =>
                  item.id === res.issue_id
                    ? { ...item, vote_count: res.vote_count, voted_by_me: res.voted }
                    : item,
                ),
              }
            : prev,
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not record vote", "error");
    } finally {
      setVotingIds((prev) => ({ ...prev, [issue.id]: false }));
    }
  };

  if (roadmapQuery.isPending) {
    return <ProjectSpinner fullScreen message="Loading roadmap…" />;
  }

  if (roadmapQuery.isError || !data) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-background p-6 text-center">
        <div className="max-w-md space-y-4 rounded-2xl border border-border bg-card p-8 shadow-sm">
          <Sparkles className="mx-auto h-10 w-10 text-muted-foreground" aria-hidden="true" />
          <h1 className="text-lg font-bold text-foreground">Roadmap unavailable</h1>
          <p className="text-sm text-muted-foreground">
            This public roadmap link is not enabled or does not exist.
          </p>
          <Link
            to="/"
            className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:opacity-90"
          >
            Back to Kanbrix
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="sticky top-0 z-20 border-b border-border/75 bg-card/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <Link to="/" className="inline-flex items-center gap-2 font-bold tracking-tight text-foreground">
              <img src="/kanbrix.svg" alt="" width="26" height="26" />
              <span className="text-base">Kanbrix</span>
            </Link>
            <span className="text-border">/</span>
            <span className="text-xs font-semibold text-muted-foreground">{data.project_name}</span>
          </div>
          <div className="flex items-center gap-2">
            {data.intake_form_slug && (
              <Link
                to={`/forms/${data.intake_form_slug}`}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-90"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
                Submit request
              </Link>
            )}
            <Link
              to="/login"
              className="inline-flex h-8 items-center rounded-md border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-accent"
            >
              Sign in
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl space-y-1.5">
            <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              {data.title}
            </h1>
            {data.description && (
              <p className="text-sm text-muted-foreground">{data.description}</p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search roadmap…"
                className="h-8 w-52 rounded-md border border-border bg-card pl-8 pr-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
            <div className="inline-flex rounded-md border border-border bg-card p-0.5 text-xs">
              {(["all", "story", "task", "bug", "epic"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTypeFilter(t)}
                  className={cn(
                    "rounded px-2 py-1 font-medium capitalize transition-colors",
                    typeFilter === t
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid gap-5 lg:grid-cols-3">
          {columns.map((col) => {
            const Icon = col.icon;
            return (
              <section
                key={col.key}
                className="flex flex-col gap-3 rounded-2xl border border-border/75 bg-card/70 p-4"
              >
                <div className="flex items-center justify-between border-b border-border/60 pb-2.5">
                  <div className="flex items-center gap-2">
                    <Icon className={cn("h-4 w-4", col.accent)} aria-hidden="true" />
                    <h2 className="text-sm font-bold text-foreground">{col.title}</h2>
                  </div>
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                    {col.items.length}
                  </span>
                </div>

                {col.items.length === 0 ? (
                  <p className="py-8 text-center text-xs text-muted-foreground">
                    No items in {col.title.toLowerCase()}.
                  </p>
                ) : (
                  <ul className="space-y-2.5">
                    {col.items.map((issue) => (
                      <li
                        key={issue.id}
                        className="flex items-start gap-3 rounded-xl border border-border/70 bg-card p-3 shadow-xs transition-colors hover:border-border"
                      >
                        <button
                          type="button"
                          disabled={Boolean(votingIds[issue.id])}
                          onClick={() => void handleToggleVote(issue)}
                          aria-pressed={issue.voted_by_me}
                          aria-label={`Upvote ${issue.title} (${issue.vote_count} votes)`}
                          className={cn(
                            "flex w-11 shrink-0 flex-col items-center justify-center rounded-lg border py-1.5 text-xs font-bold transition-colors",
                            issue.voted_by_me
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-border bg-secondary/30 text-muted-foreground hover:border-primary/50 hover:text-foreground",
                          )}
                        >
                          <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{issue.vote_count}</span>
                        </button>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                            <span className="font-mono font-semibold">{issue.identifier}</span>
                            <span>·</span>
                            <span className="rounded bg-secondary px-1.5 py-0.5 font-medium text-foreground">
                              {issue.issue_type}
                            </span>
                            <span>·</span>
                            <span>{issue.status_name}</span>
                          </div>
                          <p className="text-sm font-semibold leading-snug text-foreground">
                            {issue.title}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      </main>
    </div>
  );
}
