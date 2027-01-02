import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Activity, AlertTriangle, CheckCircle2, Wrench } from "lucide-react";
import { type IncidentUpdate, type StatuspageComponent, serviceDeskApi } from "../lib/serviceDeskApi";
import { useDocumentMeta } from "../lib/useDocumentMeta";
import { cn, formatRelativeTime } from "../lib/utils";

const STATUS_META: Record<string, { label: string; color: string }> = {
  operational: { label: "All Systems Operational", color: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40" },
  degraded: { label: "Degraded Performance", color: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40" },
  partial_outage: { label: "Partial System Outage", color: "bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/40" },
  major_outage: { label: "Major Service Outage", color: "bg-destructive/15 text-destructive border-destructive/40" },
  maintenance: { label: "Scheduled Maintenance", color: "bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/40" },
};

export function StatuspagePage() {
  const { slug = "" } = useParams();
  const [data, setData] = useState<{
    slug: string;
    title: string;
    overall_status: string;
    components: StatuspageComponent[];
    updates: IncidentUpdate[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useDocumentMeta({
    title: data ? `${data.title} — System Status | Kanbrix` : "System Status | Kanbrix",
    description: data
      ? `Live service status and incident updates for ${data.title}.`
      : "Live system statuspage powered by Kanbrix.",
    canonicalPath: slug ? `/status/${encodeURIComponent(slug)}` : undefined,
  });

  useEffect(() => {
    serviceDeskApi.incidents
      .getPublicStatuspage(slug)
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : "Statuspage unavailable"));
  }, [slug]);

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6 text-sm text-destructive">
        {error}
      </div>
    );
  }
  if (!data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6 text-sm text-muted-foreground">
        Loading status…
      </div>
    );
  }

  const meta = STATUS_META[data.overall_status] ?? STATUS_META.operational;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <main className="mx-auto max-w-3xl space-y-6 px-6 py-10">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Activity className="h-6 w-6 text-primary" />
            <h1 className="text-2xl font-bold">{data.title} — Status</h1>
          </div>
          <Link to={`/portal/${data.slug}`} className="text-sm font-medium text-primary hover:underline">
            Help Center →
          </Link>
        </div>

        <div className={cn("flex items-center gap-3 rounded-2xl border p-5 font-semibold", meta.color)}>
          {data.overall_status === "operational" ? (
            <CheckCircle2 className="h-6 w-6 shrink-0" />
          ) : data.overall_status === "maintenance" ? (
            <Wrench className="h-6 w-6 shrink-0" />
          ) : (
            <AlertTriangle className="h-6 w-6 shrink-0" />
          )}
          <span className="text-base">{meta.label}</span>
        </div>

        <section className="rounded-2xl border border-border bg-card">
          <div className="border-b border-border px-5 py-3 text-sm font-semibold">Services & Components</div>
          {data.components.length === 0 ? (
            <p className="p-5 text-sm text-muted-foreground">No public components configured yet.</p>
          ) : (
            <div className="divide-y divide-border">
              {data.components.map((comp) => {
                const cMeta = STATUS_META[comp.status] ?? STATUS_META.operational;
                return (
                  <div key={comp.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
                    <div>
                      <div className="font-medium text-foreground">{comp.name}</div>
                      {comp.description && <p className="text-xs text-muted-foreground">{comp.description}</p>}
                    </div>
                    <span className={cn("rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize", cMeta.color)}>
                      {comp.status.replace("_", " ")}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="space-y-3">
          <h2 className="text-base font-semibold">Recent Incident Updates & Post-Incident Reviews</h2>
          {data.updates.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              No recent public incidents reported.
            </p>
          ) : (
            data.updates.map((upd) => (
              <article key={upd.id} className="rounded-xl border border-border bg-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="rounded bg-secondary px-2 py-0.5 font-semibold uppercase text-foreground">
                    {upd.update_type === "pir" ? "Post-Incident Review" : upd.status_label}
                  </span>
                  <span>{formatRelativeTime(upd.created_at)}</span>
                </div>
                <h3 className="mt-2 font-semibold text-foreground">{upd.title}</h3>
                <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{upd.body}</p>
              </article>
            ))
          )}
        </section>
      </main>
    </div>
  );
}
