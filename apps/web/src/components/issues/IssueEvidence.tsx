import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api } from "../../lib/api";
import { request } from "../../lib/api/client";
import { issuePath } from "../../lib/issueLinks";
import { serviceDeskApi } from "../../lib/serviceDeskApi";
import type { Issue } from "../../types";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { SelectBox } from "../ui/SelectBox";
import { IssueToolPanel } from "./IssueTools";

type Match = {
  id: string;
  key: string;
  title: string;
  score: number;
  overlap: number;
  component: boolean;
  release: boolean;
  error_signature_match?: boolean;
  recent_proximity?: boolean;
  reasons?: string[];
  grouped: boolean;
};
type Report = {
  id: string;
  organization: string;
  organization_id: string;
  product: string;
  environment: string;
  release_line: string;
  installed: string;
  fixed_version: string;
  outcome: string;
  current_status: string;
  source: string;
  observed_at: string;
  published: boolean;
  actor: string;
};
type ResultRow = { id: string; build: string; outcome: string; notes: string; created_at: string };
type Case = { id: string; title: string; suite: string; expected: string; results: ResultRow[] };
type Section = "matches" | "installations" | "cases";

function useEvidence<T>(issue: string, section: Section, dismissed = false) {
  const [open, setOpen] = useState(false);
  const url = `/issues/${issue}/${section}`;
  const client = useQueryClient();
  const query = useQuery({
    queryKey: [url, dismissed],
    enabled: open,
    queryFn: () => request<T[]>(url + (dismissed ? "?dismissed=true" : "")),
  });
  const mutation = useMutation({
    mutationFn: async (task: () => Promise<unknown>) => task(),
    onSettled: () => client.invalidateQueries({ queryKey: [url] }),
  });
  const send = (data: unknown, path = "") =>
    request<string>(url + path, { method: "POST", body: JSON.stringify(data) });
  const status = (
    <>
      {query.isFetching && <p role="status">Loading…</p>}
      {query.error && (
        <button type="button" className="text-destructive" onClick={() => void query.refetch()}>
          Load failed. Retry
        </button>
      )}
      {mutation.error && (
        <p role="alert" className="text-destructive text-xs">
          {mutation.error.message}
        </p>
      )}
      {mutation.isPending && <p role="status">Saving…</p>}
    </>
  );
  return { open, setOpen, rows: query.data ?? [], loaded: query.isSuccess, send, mutation, status };
}

export function SimilarIssues({ issue }: { issue: string }) {
  const [dismissed, setDismissed] = useState(false);
  const { setOpen, rows, loaded, send, mutation, status } = useEvidence<Match>(issue, "matches", dismissed);
  return (
    <IssueToolPanel title="Related incidents" onToggle={setOpen}>
      {status}
      <Button type="button" size="sm" variant="outline" onClick={() => setDismissed(!dismissed)}>
        {dismissed ? "Show suggestions" : "Review dismissed"}
      </Button>
      {loaded && !rows.length && (
        <p className="text-xs">{dismissed ? "No dismissed matches." : "No similar issues found."}</p>
      )}
      {rows.map((m) => (
        <div key={m.id} className="space-y-1 text-xs">
          <a href={issuePath(m.id)} className="text-primary underline">
            {m.key} {m.title}
          </a>
          <p>
            {m.grouped ? "Grouped · " : ""}
            Match score {m.score}/100 · {m.overlap}% title word overlap{m.component && " · Same component"}
            {m.release && " · Same release"}
            {m.error_signature_match && " · Error signature"}
            {m.recent_proximity && " · Within 24h"}
          </p>
          <div className="flex gap-2">
            {(dismissed
              ? ["undo_dismissed"]
              : m.grouped
                ? ["undo_grouped", "dismissed"]
                : ["grouped", "dismissed"]
            ).map((decision) => (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                key={decision}
                disabled={mutation.isPending}
                onClick={() => mutation.mutate(() => send({ candidate_id: m.id, decision }))}
              >
                {decision === "grouped"
                  ? "Group"
                  : decision === "undo_dismissed"
                    ? "Restore"
                    : decision === "undo_grouped"
                      ? "Ungroup"
                      : "Dismiss"}
              </Button>
            ))}
          </div>
        </div>
      ))}
    </IssueToolPanel>
  );
}

function fields(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
}

export function Installations({ issue, workspace, admin }: { issue: string; workspace: string; admin: boolean }) {
  const { open, setOpen, rows, send, mutation, status } = useEvidence<Report>(issue, "installations");
  const policyUrl = `/issues/${issue}/resolution-policy`;
  const policy = useQuery({
    queryKey: [policyUrl],
    enabled: open && admin,
    queryFn: () =>
      request<{ enabled: boolean; product?: string; release_line?: string; require_all_installations?: boolean }>(
        policyUrl,
      ),
  });
  const notifUrl = `/issues/${issue}/customer-notifications`;
  const notifications = useQuery({
    queryKey: [notifUrl],
    enabled: open && admin,
    queryFn: () =>
      request<
        Array<{
          id: string;
          organization: string;
          recipient: string;
          subject: string;
          status: string;
          attempts: number;
          last_error?: string | null;
          created_at: string;
        }>
      >(notifUrl),
  });
  const [notifPreview, setNotifPreview] = useState<{
    payload: Record<string, unknown>;
    will_suppress: boolean;
    recipient: string;
    organization: string;
  } | null>(null);
  const client = useQueryClient();
  const orgs = useQuery({
    queryKey: ["installation-orgs", workspace],
    enabled: open,
    queryFn: () => serviceDeskApi.customerOrgs.list(workspace),
  });
  const [preview, setPreview] = useState<Record<string, unknown> | null>(null);
  const seen = new Set<string>();
  const [file, setFile] = useState<File>();
  return (
    <IssueToolPanel title="Customer installations" onToggle={setOpen}>
      {status}
      {open && (
        <div className="space-y-3 text-xs">
          <p>Reports older than 30 days are unknown. Only approved production updates appear in the customer portal.</p>
          {admin && policy.data && (
            <details>
              <summary className="cursor-pointer">
                Resolution ·{" "}
                {policy.data.enabled
                  ? `Verify ${policy.data.product} ${policy.data.release_line}`
                  : "Follow merge rules"}
              </summary>
              <form
                key={JSON.stringify(policy.data)}
                className="space-y-2 py-2"
                onSubmit={(e) => {
                  const f = fields(e);
                  mutation.mutate(
                    () =>
                      request(policyUrl, {
                        method: "PUT",
                        body: JSON.stringify({
                          ...f,
                          enabled: !!f.enabled,
                          require_all_installations: !!f.require_all_installations,
                        }),
                      }),
                    { onSuccess: () => void policy.refetch() },
                  );
                }}
              >
                <label className="block">
                  <input name="enabled" type="checkbox" defaultChecked={policy.data.enabled} /> Wait for verified
                  production fix
                </label>
                <label className="block">
                  <input
                    name="require_all_installations"
                    type="checkbox"
                    defaultChecked={Boolean(policy.data.require_all_installations)}
                  />{" "}
                  Require all tracked production installations verified
                </label>
                <p>
                  Stops automatic closure on merge. The next matching approved verification closes this request. A
                  reported rollback can restore its earlier status.
                </p>
                <Input label="Tracked product" name="product" defaultValue={policy.data.product} />
                <Input label="Tracked release line" name="release_line" defaultValue={policy.data.release_line} />
                <Button type="submit" size="sm" disabled={mutation.isPending}>
                  Save resolution rule
                </Button>
              </form>
            </details>
          )}
          {policy.error && <p role="alert">{policy.error.message}</p>}
          {rows.map((r) => {
            const key = JSON.stringify([r.organization_id, r.product, r.environment, r.release_line]);
            const history = seen.has(key);
            seen.add(key);
            return (
              <div key={r.id} className="rounded-md border border-border p-2 break-words">
                <strong>
                  {r.organization} · {r.product} {r.release_line}
                </strong>
                <p>
                  {r.environment} · {r.installed || "Unknown version"} {r.fixed_version && ` → ${r.fixed_version}`}
                </p>
                <p>{history ? `History · ${r.outcome}` : `Current · ${r.current_status}`}</p>
                <p className="text-muted-foreground">
                  {r.actor} · {r.source} · {new Date(r.observed_at).toLocaleString()} {r.published && "· Approved"}
                </p>
              </div>
            );
          })}
          <details>
            <summary className="cursor-pointer font-semibold">Record installation</summary>
            {orgs.error && <p role="alert">{orgs.error.message}</p>}
            <form
              className="space-y-2 py-2"
              onChange={() => setPreview(null)}
              onSubmit={(e) => {
                const f = fields(e);
                setPreview({
                  ...f,
                  source: "manual",
                  operation_id: crypto.randomUUID(),
                  observed_at: new Date().toISOString(),
                  published: !!f.published,
                });
              }}
            >
              <label>
                Organization
                <SelectBox name="organization_id" required>
                  <option value="">Select organization</option>
                  {orgs.data?.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </SelectBox>
              </label>
              <Input name="product" label="Product" required />
              <Input name="environment" label="Environment" defaultValue="production" required />
              <Input name="release_line" label="Release line" required />
              <Input name="installed" label="Installed version" />
              <Input name="fixed_version" label="Fix or backport version" />
              <label>
                Observation
                <SelectBox name="outcome">
                  {["unknown", "affected", "fix available", "deployment pending", "verified fixed", "rolled back"].map(
                    (x) => (
                      <option key={x}>{x}</option>
                    ),
                  )}
                </SelectBox>
              </label>
              {admin && (
                <label className="block">
                  <input type="checkbox" name="published" /> Approve production update for this request’s organization
                </label>
              )}
              <Button type="submit" size="sm">
                Preview report
              </Button>
            </form>
            {preview && (
              <div className="space-y-2 rounded-md bg-muted p-2">
                <p>
                  {preview.published ? "Portal update" : "Internal only"} · {String(preview.product)}{" "}
                  {String(preview.release_line)} · {String(preview.environment)} · {String(preview.outcome)}
                </p>
                <Button
                  type="button"
                  size="sm"
                  disabled={mutation.isPending}
                  onClick={() =>
                    mutation.mutate(() => send(preview), {
                      onSuccess: () => {
                        setPreview(null);
                        void client.invalidateQueries({ queryKey: ["issue-delivery", issue] });
                        void client.invalidateQueries({ queryKey: ["issue", issue] });
                        void client.invalidateQueries({ queryKey: ["issues"] });
                      },
                    })
                  }
                >
                  Confirm report
                </Button>
              </div>
            )}
          </details>
          <details>
            <summary className="cursor-pointer">Import offline report</summary>
            <p>Choose one JSON report. Imports remain internal.</p>
            <input
              aria-label="JSON report"
              className="w-full"
              type="file"
              accept=".json"
              onChange={(e) => setFile(e.target.files?.[0])}
            />
            <Button
              type="button"
              size="sm"
              disabled={!file || mutation.isPending}
              onClick={() =>
                mutation.mutate(async () => {
                  if (!file || file.size > 65536) throw Error("Choose a JSON file under 64 KB");
                  await send({ ...JSON.parse(await file.text()), source: "import", published: false });
                })
              }
            >
              Import report
            </Button>
          </details>
          {admin && (
            <details>
              <summary className="cursor-pointer font-semibold">
                Customer notifications ({notifications.data?.length ?? 0})
              </summary>
              <div className="space-y-2 py-2">
                {notifications.data?.map((n) => (
                  <div key={n.id} className="rounded-md border border-border p-2">
                    <div className="flex items-center justify-between gap-2">
                      <strong>{n.organization}</strong>
                      <span>
                        {n.status} · {n.attempts} attempt(s)
                      </span>
                    </div>
                    <p>
                      {n.recipient} · {n.subject}
                    </p>
                    {n.last_error && <p className="text-destructive">{n.last_error}</p>}
                    {n.status === "failed" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={mutation.isPending}
                        onClick={() =>
                          mutation.mutate(() => request(`${notifUrl}/${n.id}/retry`, { method: "POST" }), {
                            onSuccess: () => void notifications.refetch(),
                          })
                        }
                      >
                        Retry delivery
                      </Button>
                    )}
                  </div>
                ))}
                <form
                  className="space-y-2"
                  onSubmit={(e) => {
                    const f = fields(e);
                    const payload = {
                      operation_id: crypto.randomUUID(),
                      organization_id: f.organization_id,
                      event_kind: f.event_kind || "verified fixed",
                      recipient: f.recipient || undefined,
                      subject: f.subject,
                      body: f.body,
                    };
                    mutation.mutate(
                      async () => {
                        const res = await request<{
                          will_suppress: boolean;
                          recipient: string;
                          organization: string;
                        }>(notifUrl, {
                          method: "POST",
                          body: JSON.stringify({ ...payload, preview: true }),
                        });
                        setNotifPreview({ payload, ...res });
                      },
                    );
                  }}
                >
                  <label className="block">
                    Organization
                    <SelectBox name="organization_id" required>
                      <option value="">Select organization</option>
                      {orgs.data?.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </SelectBox>
                  </label>
                  <label className="block">
                    Event
                    <SelectBox name="event_kind" defaultValue="verified fixed">
                      <option value="fix available">fix available</option>
                      <option value="verified fixed">verified fixed</option>
                      <option value="rolled back">rolled back</option>
                    </SelectBox>
                  </label>
                  <Input name="recipient" label="Recipient email (optional override)" type="email" />
                  <Input name="subject" label="Subject" required />
                  <Input name="body" label="Message" required />
                  <Button type="submit" size="sm" disabled={mutation.isPending}>
                    Preview notification
                  </Button>
                </form>
                {notifPreview && (
                  <div className="space-y-2 rounded-md bg-muted p-2">
                    <p>
                      To {notifPreview.organization} ({notifPreview.recipient})
                      {notifPreview.will_suppress ? " · Will be suppressed by org preferences" : ""}
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      disabled={mutation.isPending}
                      onClick={() =>
                        mutation.mutate(
                          () =>
                            request(notifUrl, {
                              method: "POST",
                              body: JSON.stringify({ ...notifPreview.payload, preview: false }),
                            }),
                          {
                            onSuccess: () => {
                              setNotifPreview(null);
                              void notifications.refetch();
                            },
                          },
                        )
                      }
                    >
                      Approve & send
                    </Button>
                  </div>
                )}
              </div>
            </details>
          )}
        </div>
      )}
    </IssueToolPanel>
  );
}

export function readJUnit(text: string) {
  if (text.length > 2000000 || /<!DOCTYPE|<!ENTITY/i.test(text))
    throw Error("Use a report under 2 MB without document types or entities");
  const doc = new DOMParser().parseFromString(text, "application/xml");
  const cases = Array.from(doc.querySelectorAll("testcase"));
  if (doc.querySelector("parsererror") || !cases.length || cases.length > 500)
    throw Error("Expected a valid JUnit report with 1 to 500 cases");
  const seen = new Set<string>();
  return cases.map((node) => {
    const suite = (node.getAttribute("classname") || node.parentElement?.getAttribute("name") || "JUnit").trim();
    const title = node.getAttribute("name")?.trim();
    const key = JSON.stringify([suite, title]);
    if (!title || !suite || suite.length > 100 || title.length > 240 || seen.has(key))
      throw Error("Test names must be distinct within each suite and fit field limits");
    seen.add(key);
    const failure = node.querySelector("failure,error");
    return {
      suite,
      title,
      outcome: failure ? "failed" : node.querySelector("skipped") ? "skipped" : "passed",
      notes: (failure?.getAttribute("message") ?? "").slice(0, 1000),
    };
  });
}
async function operationId(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes).slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function FailedAttempt({
  requirement,
  initialStatus,
  test,
  result,
}: {
  requirement: Pick<Issue, "id" | "identifier" | "project_id" | "priority" | "security_level">;
  initialStatus: string;
  test: Pick<Case, "title" | "suite">;
  result: Pick<ResultRow, "id" | "build">;
}) {
  const client = useQueryClient();
  const create = useMutation({
    mutationFn: async (title: string) =>
      api.issues.create(requirement.project_id, {
        title,
        type: "Bug",
        priority: requirement.priority,
        status_id: initialStatus,
        security_level: requirement.security_level ?? "admins",
        description: `Failed attempt ${result.id} on ${requirement.identifier}. See Test coverage for evidence.`,
        links: [{ target_identifier: requirement.identifier, link_type: "relates_to" }],
      }),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ["issue-relations", requirement.id] }),
        client.invalidateQueries({ queryKey: ["issues", requirement.project_id] }),
      ]),
  });
  if (create.data)
    return (
      <a className="text-primary underline" href={issuePath(create.data.id)}>
        Open linked defect {create.data.identifier}
      </a>
    );
  return (
    <details className="mb-3">
      <summary className="cursor-pointer text-primary">Report linked defect</summary>
      <form
        className="space-y-2 py-2"
        onSubmit={(e) => {
          const f = fields(e);
          create.mutate(f.title);
        }}
      >
        <Input
          name="title"
          label="Defect title"
          required
          maxLength={255}
          minLength={2}
          defaultValue={`[${test.suite}] ${test.title} failed on ${result.build}`.slice(0, 255)}
        />
        <p>
          Links this build attempt to {requirement.identifier}. Review the title before creating the bug. Logs stay on
          the original test.
        </p>
        <Button type="submit" size="xs" disabled={create.isPending}>
          Create linked bug
        </Button>
        {create.error && <p role="alert">{create.error.message}</p>}
      </form>
    </details>
  );
}
export function RequirementTests({
  issue,
  requirement,
  initialStatus,
}: {
  issue: string;
  requirement: Issue;
  initialStatus?: string;
}) {
  const { setOpen, rows, loaded, send, mutation, status } = useEvidence<Case>(issue, "cases");
  const [filter, setFilter] = useState("");
  const [showQaOps, setShowQaOps] = useState(false);
  const [planName, setPlanName] = useState("");
  const [planBuild, setPlanBuild] = useState("");
  const testPlans = useQuery({
    queryKey: ["qa-test-plans", requirement.project_id],
    enabled: showQaOps,
    queryFn: () =>
      request<Array<{ id: string; name: string; target_build: string; status: string; revision: number; case_ids: string[] }>>(
        `/projects/${requirement.project_id}/qa/test-plans`,
      ),
  });
  const retestQueue = useQuery({
    queryKey: ["qa-retest-queue", requirement.project_id],
    enabled: showQaOps,
    queryFn: () =>
      request<Array<{ case_id: string; suite: string; title: string; latest_outcome: string; latest_build?: string; flaky: boolean }>>(
        `/projects/${requirement.project_id}/qa/retest-queue`,
      ),
  });
  const attempts = (c: Case) => c.results.filter((r) => !filter || r.build === filter);
  return (
    <IssueToolPanel title="Test coverage" onToggle={setOpen}>
      {status}
      {loaded && (
        <div className="space-y-3 text-xs">
          <Input label="Filter by build" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <p>
            {["passed", "failed", "skipped", "untested"]
              .map(
                (outcome) =>
                  `${rows.filter((c) => (attempts(c)[0]?.outcome ?? "untested") === outcome).length} ${outcome}`,
              )
              .join(" · ")}
          </p>
          {rows.map((c) => (
            <details key={c.id} className="rounded-md border border-border p-2">
              <summary className="cursor-pointer break-words">
                {c.suite} · {c.title} · <strong>{attempts(c)[0]?.outcome ?? "untested"}</strong>
              </summary>
              <p className="py-2 whitespace-pre-wrap">{c.expected}</p>
              {attempts(c).map((r) => (
                <div key={r.id} className="mb-2 break-words">
                  {r.build} · {r.outcome} · {new Date(r.created_at).toLocaleString()} {r.notes}
                  {r.outcome === "failed" && initialStatus && (
                    <FailedAttempt requirement={requirement} initialStatus={initialStatus} test={c} result={r} />
                  )}
                </div>
              ))}
              <form
                className="space-y-2"
                onSubmit={(e) => {
                  const f = fields(e);
                  const op = crypto.randomUUID();
                  mutation.mutate(() => send({ ...f, operation_id: op }, `/${c.id}/results`));
                }}
              >
                <Input label="Build ID" name="build" required defaultValue={filter} />
                <SelectBox name="outcome" aria-label="Result">
                  <option>passed</option>
                  <option>failed</option>
                  <option>skipped</option>
                </SelectBox>
                <Input label="Result notes" name="notes" />
                <Button type="submit" size="sm" disabled={mutation.isPending}>
                  Record attempt
                </Button>
              </form>
            </details>
          ))}
          <details>
            <summary className="cursor-pointer">Add case</summary>
            <form
              className="space-y-2 py-2"
              onSubmit={(e) => {
                const form = e.currentTarget;
                const f = fields(e);
                mutation.mutate(() => send(f), { onSuccess: () => form.reset() });
              }}
            >
              <Input label="Suite" name="suite" required />
              <Input label="Test name" name="title" required />
              <Input label="Expected result" name="expected" required />
              <Button type="submit" size="sm" disabled={mutation.isPending}>
                Save case
              </Button>
            </form>
          </details>
          <details>
            <summary className="cursor-pointer">Import JUnit XML</summary>
            <p>Failure messages are stored with results. Remove secrets before import.</p>
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                mutation.mutate(async () => {
                  const file = data.get("xml"),
                    build = String(data.get("build")).trim();
                  if (!(file instanceof File) || file.size > 2000000 || !build)
                    throw Error("Choose a JUnit XML file under 2 MB and a build");
                  const xml = await file.text();
                  const tests = readJUnit(xml);
                  const operation_id = await operationId(JSON.stringify([build, xml]));
                  await send({ build, operation_id, tests }, "/import");
                });
              }}
            >
              <Input label="Report build" name="build" maxLength={128} required />
              <input name="xml" type="file" accept=".xml" required aria-label="JUnit XML" className="w-full" />
              <Button type="submit" size="sm" disabled={mutation.isPending}>
                Import results
              </Button>
            </form>
          </details>
          <details onToggle={(e) => setShowQaOps(e.currentTarget.open)}>
            <summary className="cursor-pointer font-medium">Project test plans &amp; flaky retest queue</summary>
            <div className="mt-2 space-y-3">
              <div className="space-y-1">
                <strong>Retest queue ({retestQueue.data?.length ?? 0})</strong>
                {retestQueue.data?.length === 0 && <p className="text-muted-foreground">No failing or flaky cases.</p>}
                {retestQueue.data?.map((q) => (
                  <p key={q.case_id}>
                    {q.suite} · {q.title} · {q.latest_outcome}
                    {q.flaky ? " · Flaky" : ""}
                    {q.latest_build ? ` (${q.latest_build})` : ""}
                  </p>
                ))}
              </div>
              <div className="space-y-1 border-t border-border pt-2">
                <strong>Versioned test plans ({testPlans.data?.length ?? 0})</strong>
                {testPlans.data?.map((tp) => (
                  <p key={tp.id}>
                    {tp.name} · v{tp.revision} · {tp.status} · {tp.case_ids.length} case(s)
                    {tp.target_build ? ` · ${tp.target_build}` : ""}
                  </p>
                ))}
                <form
                  className="space-y-2 pt-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    mutation.mutate(
                      () =>
                        request(`/projects/${requirement.project_id}/qa/test-plans`, {
                          method: "POST",
                          body: JSON.stringify({
                            name: planName.trim(),
                            target_build: planBuild.trim(),
                            case_ids: rows.map((c) => c.id),
                          }),
                        }),
                      {
                        onSuccess: () => {
                          setPlanName("");
                          setPlanBuild("");
                          void testPlans.refetch();
                        },
                      },
                    );
                  }}
                >
                  <Input
                    label="New test plan name"
                    value={planName}
                    onChange={(e) => setPlanName(e.target.value)}
                    required
                  />
                  <Input
                    label="Target build (optional)"
                    value={planBuild}
                    onChange={(e) => setPlanBuild(e.target.value)}
                  />
                  <Button type="submit" size="sm" disabled={!planName.trim() || mutation.isPending}>
                    Create plan with {rows.length} case(s)
                  </Button>
                </form>
              </div>
            </div>
          </details>
        </div>
      )}
    </IssueToolPanel>
  );
}
