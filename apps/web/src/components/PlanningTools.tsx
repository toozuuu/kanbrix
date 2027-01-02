import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { request } from "../lib/api/client";
import { issuePath } from "../lib/issueLinks";
import { ExtensionCatalog } from "./ExtensionCatalog";
import { Button } from "./ui/Button";
import { DateField } from "./ui/DateField";
import { Input } from "./ui/Input";
import { SelectBox } from "./ui/SelectBox";
import { Whiteboard } from "./Whiteboard";
import { WorkspaceApps } from "./WorkspaceApps";

type Project = { id: string; name: string };
type Entry = {
  id: string;
  project: string | null;
  project_id?: string | null;
  percent: number;
  kind: string;
  rate_cents: number;
  currency?: string;
  correction_of?: string | null;
  note?: string;
  approved_at: string | null;
};
type Resource = { user_id: string; name: string; entries: Entry[] };
type Item = {
  blocks?: string[];
  id: string;
  title: string;
  issue_number: number;
  updated_at: string;
  due_date: string | null;
};
type ForecastDetail = {
  status: string;
  p50_sprints?: number | null;
  p80_sprints?: number | null;
  optimistic_sprints?: number | null;
  interval_coverage_pct?: number | null;
  risk_factors?: string[];
};
type Plan = {
  key: string;
  project_id: string;
  open: number;
  items: Item[];
  velocity: number[];
  forecast?: ForecastDetail;
  previous_snapshot?: { p50_delta?: number | null; captured_at?: string } | null;
};
type Move = { id: string; updated_at: string; due_date: string };

export function capacity(entries: Entry[], weekday: number) {
  const leave = entries.reduce((n, e) => n + (e.kind === "leave" ? e.percent : 0), 0);
  const available = weekday === 0 || weekday === 6 ? 0 : Math.max(0, 100 - leave);
  const assigned = entries.reduce((n, e) => n + (e.kind === "allocation" ? e.percent : 0), 0);
  const approved = entries.reduce(
    (n, e) => n + (e.kind === "timesheet" && e.approved_at ? Math.round((e.rate_cents * 8 * e.percent) / 100) : 0),
    0,
  );
  return { available, assigned, overload: Math.max(0, assigned - available), approved };
}
function throughput(history: number[]) {
  const sorted = [...history].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function forecast(open: number, history: number[]) {
  if (!open) return "Complete";
  if (history.length < 3) return "Unknown · need 3 completed sprints";
  const median = throughput(history);
  if (!median) return "Unknown · no typical throughput";
  const estimate = `${Math.ceil(open / median)} sprints at ${median} items per sprint (median of ${history.length})`;
  // The API returns newest first. Each prediction uses only older sprints.
  const errors = history.slice(0, -3).map((actual, i) => Math.abs(actual - throughput(history.slice(i + 1))));
  if (!errors.length) return estimate;
  const mae = errors.reduce((sum, error) => sum + error, 0) / errors.length;
  const slow = Math.min(...history);
  const fast = Math.max(...history);
  const range = slow
    ? `${Math.ceil(open / fast)}–${Math.ceil(open / slow)} sprints`
    : "no upper bound at zero throughput";
  return `${estimate}. At observed extremes, ${range}. Mean absolute error ${mae.toFixed(1)} items across ${errors.length} held-out sprint(s).`;
}
export function propagateDates(items: Item[], selected: Record<string, Move>) {
  const graph = new Map(items.map((item) => [item.id, item]));
  const moves = { ...selected };
  const reachable = new Set(Object.keys(selected));
  const incoming = new Map<string, number>();
  for (const id of reachable) {
    for (const to of graph.get(id)?.blocks ?? []) {
      if (!graph.has(to)) continue;
      reachable.add(to);
      incoming.set(to, (incoming.get(to) ?? 0) + 1);
    }
  }
  const queue = Array.from(reachable).filter((id) => !incoming.has(id));
  for (const id of queue) {
    const from = moves[id]?.due_date ?? graph.get(id)?.due_date;
    for (const to of graph.get(id)?.blocks ?? []) {
      const target = graph.get(to);
      if (!target) continue;
      const previous = moves[to]?.due_date ?? target.due_date;
      if (from && (!previous || previous.slice(0, 10) <= from.slice(0, 10))) {
        const date = new Date(`${from.slice(0, 10)}T12:00:00Z`);
        date.setUTCDate(date.getUTCDate() + 1);
        moves[to] = { id: to, due_date: date.toISOString(), updated_at: moves[to]?.updated_at ?? target.updated_at };
      }
      const remaining = (incoming.get(to) ?? 1) - 1;
      incoming.set(to, remaining);
      if (!remaining) queue.push(to);
    }
  }
  return { moves, cycle: queue.length !== reachable.size };
}
function Scenarios({ workspace }: { workspace: string }) {
  const url = `/workspaces/${workspace}/planning`;
  const query = useQuery({ queryKey: [url], queryFn: () => request<Plan[]>(url) });
  const [moves, setMoves] = useState<Record<string, Move>>({});
  const [date, setDate] = useState("");
  const [cascade, setCascade] = useState(false);
  const items = query.data?.flatMap((p) => p.items) ?? [];
  const preview = cascade ? propagateDates(items, moves) : { moves, cycle: false };
  const changed = Object.values(preview.moves);
  const stale = changed.some((m) => !items.some((i) => i.id === m.id && i.updated_at === m.updated_at));
  const apply = useMutation({
    mutationFn: () => request<number>(url, { method: "POST", body: JSON.stringify(changed) }),
    onSuccess: () => {
      setMoves({});
      void query.refetch();
    },
  });
  const captureSnapshot = useMutation({
    mutationFn: () => request(`${url}/snapshots`, { method: "POST" }),
    onSuccess: () => void query.refetch(),
  });
  const [showShared, setShowShared] = useState(false);
  const [relName, setRelName] = useState("");
  const [relDate, setRelDate] = useState("");
  const [scenName, setScenName] = useState("");
  const sharedReleases = useQuery({
    queryKey: ["shared-releases", workspace],
    enabled: showShared,
    queryFn: () =>
      request<Array<{ id: string; name: string; target_date?: string | null; status: string; project_ids: string[]; redacted_project_count?: number }>>(
        `${url}/shared-releases`,
      ),
  });
  const savedScenarios = useQuery({
    queryKey: ["planning-scenarios", workspace],
    enabled: showShared,
    queryFn: () =>
      request<Array<{ id: string; name: string; revision: number; changes_json: Move[]; updated_at: string }>>(
        `${url}/scenarios`,
      ),
  });
  const saveRelease = useMutation({
    mutationFn: () =>
      request(`${url}/shared-releases`, {
        method: "POST",
        body: JSON.stringify({
          name: relName.trim(),
          target_date: relDate || null,
          project_ids: query.data?.map((p) => p.project_id) ?? [],
        }),
      }),
    onSuccess: () => {
      setRelName("");
      setRelDate("");
      void sharedReleases.refetch();
    },
  });
  const saveScenario = useMutation({
    mutationFn: () =>
      request(`${url}/scenarios`, {
        method: "POST",
        body: JSON.stringify({ name: scenName.trim(), changes: changed }),
      }),
    onSuccess: () => {
      setScenName("");
      void savedScenarios.refetch();
    },
  });
  const ids = Object.keys(preview.moves);
  if (query.error) return <p role="alert">{query.error.message}</p>;
  if (!query.data) return <p>Loading plan…</p>;
  const latest = query.data
    .flatMap((p) => p.items)
    .map((i) => preview.moves[i.id]?.due_date ?? i.due_date)
    .filter((d): d is string => !!d)
    .sort()
    .pop();
  return (
    <div className="space-y-3">
      <p>
        Choose issues across projects and set a shared target date. Edits stay local until applied. Latest planned due
        date · {latest?.slice(0, 10) ?? "Unknown"}
      </p>
      <div className="flex flex-wrap gap-3 items-end">
        <DateField
          label="Target date"
          value={date}
          onChange={(value) => {
            setDate(value);
            if (value)
              setMoves(
                Object.fromEntries(Object.values(moves).map((m) => [m.id, { ...m, due_date: `${value}T12:00:00Z` }])),
              );
          }}
        />
        <label>
          <input
            type="checkbox"
            checked={cascade}
            disabled={apply.isPending}
            onChange={(e) => setCascade(e.target.checked)}
          />{" "}
          Move blocked work to at least one calendar day after each visible predecessor in the draft
        </label>
        <Button
          disabled={!date || !ids.length || ids.length > 100 || stale || preview.cycle || apply.isPending}
          onClick={() => apply.mutate()}
        >
          Apply {ids.length} changes
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            setMoves({});
            apply.reset();
            void query.refetch();
          }}
        >
          Discard and refresh
        </Button>
        <Button
          variant="outline"
          disabled={captureSnapshot.isPending}
          onClick={() => captureSnapshot.mutate()}
        >
          Capture forecast snapshot
        </Button>
      </div>
      {preview.cycle && <p role="alert">Dependency cycle detected. Resolve the links or turn off automatic moves.</p>}
      {stale && (
        <p role="alert">A selected issue changed or became unavailable. Discard and refresh before applying.</p>
      )}
      {ids.length > 100 && <p role="alert">Select a smaller scenario. The limit is 100 changes.</p>}
      {apply.error && <p role="alert">{apply.error.message}</p>}
      {apply.isSuccess && <p role="status">Saved {apply.data} dates.</p>}
      <div className="flex gap-4 overflow-x-auto pb-2">
        {query.data.map((p) => (
          <div className="w-72 shrink-0 rounded-xl bg-muted p-3" key={p.project_id}>
            <strong>
              {p.key} · {p.open} open
            </strong>
            <p className="py-2 text-xs">{forecast(p.open, p.velocity)}</p>
            {p.forecast?.status === "calibrated" && p.forecast.p50_sprints != null && (
              <p className="pb-1 text-[11px] text-muted-foreground">
                P50: {p.forecast.p50_sprints} sp · P80: {p.forecast.p80_sprints ?? "?"} sp
                {p.forecast.interval_coverage_pct != null && ` · Backtest coverage ${p.forecast.interval_coverage_pct}%`}
                {p.previous_snapshot?.p50_delta != null &&
                  ` · Delta ${p.previous_snapshot.p50_delta >= 0 ? "+" : ""}${p.previous_snapshot.p50_delta}`}
              </p>
            )}
            {p.forecast?.risk_factors && p.forecast.risk_factors.length > 0 && (
              <p className="pb-2 text-[11px] text-amber-600 dark:text-amber-400">
                Risks: {p.forecast.risk_factors.join(" · ")}
              </p>
            )}
            <ul className="max-h-80 space-y-2 overflow-auto">
              {p.items.map((i) => (
                <li key={i.id} className="rounded-lg bg-card p-2 text-xs">
                  <input
                    type="checkbox"
                    aria-label={`Move ${p.key}-${i.issue_number}`}
                    disabled={!date || apply.isPending}
                    checked={!!moves[i.id]}
                    onChange={(e) => {
                      const next = { ...moves };
                      if (e.target.checked)
                        next[i.id] = { id: i.id, updated_at: i.updated_at, due_date: `${date}T12:00:00Z` };
                      else delete next[i.id];
                      setMoves(next);
                    }}
                  />{" "}
                  <a className="text-primary" href={issuePath(i.id)}>
                    {p.key}-{i.issue_number}
                  </a>{" "}
                  {i.title}
                  <p>
                    {i.due_date?.slice(0, 10) ?? "Unscheduled"}{" "}
                    {preview.moves[i.id] && ` → ${preview.moves[i.id].due_date.slice(0, 10)}`}
                    {preview.moves[i.id] && !moves[i.id] && " · Dependency"}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <details
        className="rounded-lg border border-border p-3 text-xs"
        onToggle={(e) => setShowShared(e.currentTarget.open)}
      >
        <summary className="cursor-pointer font-semibold">Shared releases &amp; collaborative scenarios</summary>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <strong>Shared cross-project releases</strong>
            {sharedReleases.data?.map((r) => (
              <p key={r.id}>
                {r.name} · {r.status} · {r.target_date ?? "Unscheduled"} · {r.project_ids.length} visible project(s)
                {(r.redacted_project_count ?? 0) > 0 ? ` (+${r.redacted_project_count} restricted)` : ""}
              </p>
            ))}
            <div className="flex flex-wrap items-end gap-2">
              <Input label="Release name" value={relName} onChange={(e) => setRelName(e.target.value)} />
              <DateField label="Target date" size="sm" value={relDate} onChange={setRelDate} />
              <Button
                type="button"
                size="sm"
                disabled={!relName.trim() || saveRelease.isPending}
                onClick={() => saveRelease.mutate()}
              >
                Create release
              </Button>
            </div>
          </div>
          <div className="space-y-2">
            <strong>Saved scenarios</strong>
            {savedScenarios.data?.map((sc) => (
              <div key={sc.id} className="flex items-center justify-between gap-2">
                <span>
                  {sc.name} · v{sc.revision} · {sc.changes_json.length} move(s)
                </span>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    setMoves(Object.fromEntries(sc.changes_json.map((m) => [m.id, m])))
                  }
                >
                  Load
                </Button>
              </div>
            ))}
            <div className="flex flex-wrap items-end gap-2">
              <Input label="Scenario name" value={scenName} onChange={(e) => setScenName(e.target.value)} />
              <Button
                type="button"
                size="sm"
                disabled={!scenName.trim() || saveScenario.isPending}
                onClick={() => saveScenario.mutate()}
              >
                Save current draft ({changed.length})
              </Button>
            </div>
          </div>
        </div>
      </details>
    </div>
  );
}
function Resources({ workspace, projects }: { workspace: string; projects: Project[] }) {
  const [day, setDay] = useState(new Date().toISOString().slice(0, 10));
  const [kind, setKind] = useState("allocation");
  const [currency, setCurrency] = useState("USD");
  const [showFinance, setShowFinance] = useState(false);
  const [fxFrom, setFxFrom] = useState("EUR");
  const [fxTo, setFxTo] = useState("USD");
  const [fxRate, setFxRate] = useState("1.10");
  const [budgetProject, setBudgetProject] = useState(projects[0]?.id ?? "");
  const [budgetAmount, setBudgetAmount] = useState("10000");
  const [budgetThreshold, setBudgetThreshold] = useState("80");
  const url = `/workspaces/${workspace}/allocations`;
  const query = useQuery({
    queryKey: [url, day],
    enabled: !!day,
    queryFn: () => request<Resource[]>(`${url}?day=${day}`),
  });
  const calendar = useQuery({
    queryKey: ["work-calendar", workspace],
    enabled: showFinance,
    queryFn: () =>
      request<{ name: string; timezone: string; work_days: number[]; hours_per_day: number; holidays: string[] }>(
        `/workspaces/${workspace}/work-calendar`,
      ),
  });
  const budgets = useQuery({
    queryKey: ["project-budgets", workspace],
    enabled: showFinance,
    queryFn: () =>
      request<
        Array<{
          project_id: string;
          project_name: string;
          currency: string;
          budget_cents: number;
          spent_cents: number | null;
          utilization_pct: number | null;
          alert_threshold_pct: number;
          threshold_exceeded: boolean;
          missing_exchange_rates: string[];
        }>
      >(`/workspaces/${workspace}/budgets`),
  });
  const fxRates = useQuery({
    queryKey: ["exchange-rates", workspace],
    enabled: showFinance,
    queryFn: () =>
      request<Array<{ from_currency: string; to_currency: string; rate: number }>>(
        `/workspaces/${workspace}/exchange-rates`,
      ),
  });
  const save = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) =>
      request(url + path, { method: "POST", body: JSON.stringify(body) }),
    onSuccess: () => {
      void query.refetch();
      if (showFinance) void budgets.refetch();
    },
  });
  const saveFinance = useMutation({
    mutationFn: ({ endpoint, method, body }: { endpoint: string; method: "POST" | "PUT"; body: unknown }) =>
      request(endpoint, { method, body: JSON.stringify(body) }),
    onSuccess: () => {
      void calendar.refetch();
      void budgets.refetch();
      void fxRates.refetch();
    },
  });
  return (
    <div className="space-y-3">
      <p>Configurable work calendar, explicit ISO currencies with FX rates, project budgets, and immutable approved timesheet corrections.</p>
      <DateField label="Work day" value={day} onChange={setDay} />
      <form
        className="grid gap-3 sm:grid-cols-3 items-end"
        onSubmit={(e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.currentTarget));
          save.mutate({
            path: "",
            body: {
              user_id: f.user,
              project_id: kind === "leave" ? null : f.project,
              work_day: day,
              kind,
              percent: Number(f.percent),
              rate_cents: Math.round(Number(f.rate ?? 0) * 100),
              currency: kind === "leave" ? "USD" : currency,
              operation_id: crypto.randomUUID(),
            },
          });
        }}
      >
        <label>
          Member
          <SelectBox name="user" required>
            {query.data?.map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.name}
              </option>
            ))}
          </SelectBox>
        </label>
        <label>
          Entry
          <SelectBox value={kind} onChange={(e) => setKind(e.target.value)}>
            <option>allocation</option>
            <option>timesheet</option>
            <option>leave</option>
          </SelectBox>
        </label>
        {kind !== "leave" && (
          <label>
            Project
            <SelectBox name="project" required>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </SelectBox>
          </label>
        )}
        <Input label="Percent of day" type="number" required min={1} max={100} name="percent" />
        {kind !== "leave" && (
          <>
            <Input label="Hourly rate" type="number" name="rate" step="0.01" min={0} defaultValue={0} />
            <label>
              Currency
              <SelectBox value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {["USD", "EUR", "GBP", "CAD", "AUD", "JPY"].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </SelectBox>
            </label>
          </>
        )}
        <Button disabled={!day || save.isPending || !query.data?.length} type="submit">
          Add entry
        </Button>
      </form>
      {(query.error || save.error || saveFinance.error) && (
        <p role="alert">{query.error?.message ?? save.error?.message ?? saveFinance.error?.message}</p>
      )}
      {query.data?.map((m) => {
        const c = capacity(m.entries, new Date(day).getUTCDay());
        return (
          <div key={m.user_id} className="rounded-lg border border-border p-3">
            <p>
              <strong>{m.name}</strong> · {c.assigned}% assigned · {c.available}% available · $
              {(c.approved / 100).toFixed(2)} approved{" "}
              {c.overload > 0 && <strong className="text-destructive">· {c.overload} pp over capacity</strong>}
            </p>
            {m.entries.map((e) => (
              <p key={e.id} className="flex flex-wrap items-center gap-2 py-1 text-xs">
                <span>
                  {e.project} {e.kind} · {e.percent}% {e.currency ? `(${e.currency})` : ""}
                  {e.correction_of ? " · Correction" : ""}
                </span>
                {e.approved_at ? (
                  <>
                    <span>· Approved</span>
                    {e.kind === "timesheet" && !e.correction_of && e.project_id && (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={save.isPending}
                        onClick={() =>
                          save.mutate({
                            path: "",
                            body: {
                              user_id: m.user_id,
                              project_id: e.project_id,
                              work_day: day,
                              kind: "timesheet",
                              percent: -Math.min(25, Math.abs(e.percent)),
                              rate_cents: e.rate_cents,
                              currency: e.currency ?? "USD",
                              correction_of: e.id,
                              note: "Immutable adjustment",
                              operation_id: crypto.randomUUID(),
                            },
                          })
                        }
                      >
                        Add correction
                      </Button>
                    )}
                  </>
                ) : (
                  e.kind === "timesheet" && (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={save.isPending}
                      onClick={() => save.mutate({ path: `/${e.id}/approve`, body: {} })}
                    >
                      Approve
                    </Button>
                  )
                )}
              </p>
            ))}
          </div>
        );
      })}
      <details
        className="rounded-lg border border-border p-3 text-xs"
        onToggle={(e) => setShowFinance(e.currentTarget.open)}
      >
        <summary className="cursor-pointer font-semibold">
          Work calendar, exchange rates &amp; project budgets
        </summary>
        <div className="mt-3 space-y-4">
          {calendar.data && (
            <div className="flex flex-wrap items-end gap-2">
              <p className="w-full text-muted-foreground">
                Active calendar: {calendar.data.name} · {calendar.data.timezone} · {calendar.data.hours_per_day}h/day
              </p>
            </div>
          )}
          <div className="space-y-2 border-t border-border pt-2">
            <strong>Exchange rates</strong>
            {fxRates.data?.map((r) => (
              <p key={`${r.from_currency}-${r.to_currency}`}>
                1 {r.from_currency} = {r.rate} {r.to_currency}
              </p>
            ))}
            <div className="flex flex-wrap items-end gap-2">
              <Input label="From" maxLength={3} value={fxFrom} onChange={(e) => setFxFrom(e.target.value.toUpperCase())} />
              <Input label="To" maxLength={3} value={fxTo} onChange={(e) => setFxTo(e.target.value.toUpperCase())} />
              <Input label="Rate" type="number" step="0.0001" value={fxRate} onChange={(e) => setFxRate(e.target.value)} />
              <Button
                type="button"
                size="sm"
                disabled={saveFinance.isPending}
                onClick={() =>
                  saveFinance.mutate({
                    endpoint: `/workspaces/${workspace}/exchange-rates`,
                    method: "POST",
                    body: { from_currency: fxFrom, to_currency: fxTo, rate: Number(fxRate) },
                  })
                }
              >
                Save rate
              </Button>
            </div>
          </div>
          <div className="space-y-2 border-t border-border pt-2">
            <strong>Project budgets</strong>
            {budgets.data?.map((b) => (
              <p key={b.project_id}>
                <strong>{b.project_name}</strong> · Budget {(b.budget_cents / 100).toFixed(2)} {b.currency} ·{" "}
                {b.spent_cents != null
                  ? `Spent ${(b.spent_cents / 100).toFixed(2)} (${b.utilization_pct ?? 0}%)`
                  : `Missing FX: ${b.missing_exchange_rates.join(", ")}`}
                {b.threshold_exceeded && (
                  <strong className="ml-1 text-destructive">· Alert (&gt;={b.alert_threshold_pct}%)</strong>
                )}
              </p>
            ))}
            <div className="flex flex-wrap items-end gap-2">
              <label>
                Project
                <SelectBox value={budgetProject} onChange={(e) => setBudgetProject(e.target.value)}>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </SelectBox>
              </label>
              <Input
                label="Budget amount"
                type="number"
                value={budgetAmount}
                onChange={(e) => setBudgetAmount(e.target.value)}
              />
              <Input
                label="Alert %"
                type="number"
                min={1}
                max={100}
                value={budgetThreshold}
                onChange={(e) => setBudgetThreshold(e.target.value)}
              />
              <Button
                type="button"
                size="sm"
                disabled={!budgetProject || saveFinance.isPending}
                onClick={() =>
                  saveFinance.mutate({
                    endpoint: `/workspaces/${workspace}/budgets`,
                    method: "POST",
                    body: {
                      project_id: budgetProject,
                      currency,
                      budget_cents: Math.round(Number(budgetAmount) * 100),
                      alert_threshold_pct: Number(budgetThreshold) || 80,
                    },
                  })
                }
              >
                Save budget
              </Button>
            </div>
          </div>
        </div>
      </details>
    </div>
  );
}
export function PlanningTools({
  workspace,
  projects,
  admin,
}: {
  workspace: string;
  projects: Project[];
  admin: boolean;
}) {
  const [view, setView] = useState("");
  const [id, setId] = useState("");
  const { user } = useAuth();
  const chosen = projects.find((p) => p.id === id)?.id ?? projects[0]?.id;
  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-4 text-sm">
      <div className="flex flex-wrap gap-2">
        {[
          "Scenarios & forecasts",
          "Whiteboard",
          "Offline",
          "Applications",
          ...(admin ? ["Resources & costs", "Extensions"] : []),
        ].map((label) => (
          <Button
            key={label}
            size="sm"
            variant={view === label ? "default" : "outline"}
            aria-pressed={view === label}
            onClick={() => setView(view === label ? "" : label)}
          >
            {label}
          </Button>
        ))}
      </div>
      {view === "Scenarios & forecasts" && <Scenarios workspace={workspace} />}
      {view === "Offline" && (
        <div className="space-y-2">
          <p>
            Save a private copy of open ticket titles and dates. Bookmark the offline editor before disconnecting.
            Signing out clears saved copies.
          </p>
          <SelectBox aria-label="Offline project" value={chosen ?? ""} onChange={(e) => setId(e.target.value)}>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </SelectBox>
          {chosen && (
            <a className="block text-primary underline" href={`/offline.html?workspace=${workspace}&project=${chosen}`}>
              Open offline editor
            </a>
          )}
        </div>
      )}
      {view === "Applications" && <WorkspaceApps workspace={workspace} admin={admin} />}
      {view === "Extensions" && admin && <ExtensionCatalog workspace={workspace} />}
      {view === "Resources & costs" && admin && <Resources workspace={workspace} projects={projects} />}
      {view === "Whiteboard" && (
        <>
          <SelectBox aria-label="Whiteboard project" value={chosen ?? ""} onChange={(e) => setId(e.target.value)}>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </SelectBox>
          {chosen && user && <Whiteboard key={chosen + user.id} project={chosen} user={user.id} />}
        </>
      )}
    </section>
  );
}
