import { api } from "../lib/api";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  Bell,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  ExternalLink,
  Headphones,
  Layers,
  Pause,
  Play,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Star,
  Trash2,
  Wrench,
} from "lucide-react";
import { useWorkspace } from "../context/WorkspaceContext";
import { useToast } from "../components/ui/Toast";
import { Button } from "../components/ui/Button";
import { DateField } from "../components/ui/DateField";
import { SelectBox } from "../components/ui/SelectBox";
import { DeploymentGatesPanel } from "../components/service-desk/DeploymentGatesPanel";
import {
  type AlertIntegration,
  type CannedResponse,
  type ChangeFreezeWindow,
  type ChangeRequestItem,
  type CsatSummaryResponse,
  type CustomerOrganization,
  type EvaluatedSlaResponse,
  type IssueApproval,
  type KbAnalyticsResponse,
  type OncallScheduleWithActive,
  type ProblemRecordItem,
  type QueueIssueItem,
  type ServiceAlert,
  type ServicePortalConfig,
  type ServiceQueue,
  type ServiceRequestType,
  type SlaCalendar,
  type SlaRule,
  type StatuspageComponent,
  serviceDeskApi,
} from "../lib/serviceDeskApi";
import { cn, formatRelativeTime } from "../lib/utils";

type TabId = "queues" | "portal" | "slas" | "changes" | "incidents" | "problems";

const TABS: Array<{ id: TabId; label: string; icon: typeof Headphones }> = [
  { id: "queues", label: "Queues & Replies", icon: Headphones },
  { id: "portal", label: "Portal, Forms & Orgs", icon: Building2 },
  { id: "slas", label: "SLAs, CSAT & KB", icon: Clock },
  { id: "changes", label: "Approvals & Changes", icon: ShieldCheck },
  { id: "incidents", label: "Alerts, On-Call & Status", icon: Bell },
  { id: "problems", label: "Problems", icon: Wrench },
];

export function ServiceDeskPage() {
  const { currentWorkspace, currentProject } = useWorkspace();
  const { toast } = useToast();
  const wsId = currentWorkspace?.id;
  const projectId = currentProject?.id;

  const [tab, setTab] = useState<TabId>("queues");

  // Queues & Canned Responses
  const [preset, setPreset] = useState<string>("all");
  const [selectedQueueId, setSelectedQueueId] = useState<string | undefined>();
  const [queues, setQueues] = useState<ServiceQueue[]>([]);
  const [queueIssues, setQueueIssues] = useState<QueueIssueItem[]>([]);
  const [canned, setCanned] = useState<CannedResponse[]>([]);
  const [newQueueName, setNewQueueName] = useState("");
  const [newQueueMode, setNewQueueMode] = useState("manual");
  const [agentIds, setAgentIds] = useState<string[]>([]);
  useEffect(() => { if (projectId) setAgentIds([]); }, [projectId]);
  const agents = useQuery({
    queryKey: ["workspace-members", wsId],
    queryFn: () => api.workspaces.members(wsId!),
    enabled: !!wsId && newQueueMode !== "manual",
  });
  const gateVersion = useRef(0);
  const [newCannedTitle, setNewCannedTitle] = useState("");
  const [newCannedShortcut, setNewCannedShortcut] = useState("");
  const [newCannedBody, setNewCannedBody] = useState("");

  // Portal, Request Types & Customer Orgs
  const [portalCfg, setPortalCfg] = useState<ServicePortalConfig | null>(null);
  const [requestTypes, setRequestTypes] = useState<ServiceRequestType[]>([]);
  const [customerOrgs, setCustomerOrgs] = useState<CustomerOrganization[]>([]);
  const [newRtCat, setNewRtCat] = useState("IT Help");
  const [newRtName, setNewRtName] = useState("");
  const [newRtDesc, setNewRtDesc] = useState("");
  const [newRtSchema, setNewRtSchema] = useState("[]");
  const [newOrgName, setNewOrgName] = useState("");
  const [newOrgDomains, setNewOrgDomains] = useState("");
  const [newOrgTier, setNewOrgTier] = useState("standard");

  // SLAs, CSAT & KB
  const [calendars, setCalendars] = useState<SlaCalendar[]>([]);
  const [slaRules, setSlaRules] = useState<SlaRule[]>([]);
  const [slaEval, setSlaEval] = useState<EvaluatedSlaResponse | null>(null);
  const [csatSummary, setCsatSummary] = useState<CsatSummaryResponse | null>(null);
  const [kbStats, setKbStats] = useState<KbAnalyticsResponse | null>(null);
  const [calName, setCalName] = useState("");
  const [calStart, setCalStart] = useState(9);
  const [calEnd, setCalEnd] = useState(17);
  const [ruleName, setRuleName] = useState("");
  const [rulePriority, setRulePriority] = useState("High");
  const [ruleFirstMin, setRuleFirstMin] = useState(60);
  const [ruleResMin, setRuleResMin] = useState(480);

  // Approvals & Changes
  const [approvals, setApprovals] = useState<IssueApproval[]>([]);
  const [changes, setChanges] = useState<ChangeRequestItem[]>([]);
  const [freezes, setFreezes] = useState<ChangeFreezeWindow[]>([]);
  const [freezeName, setFreezeName] = useState("");
  const [freezeType, setFreezeType] = useState("freeze");
  const [freezeStart, setFreezeStart] = useState("");
  const [freezeEnd, setFreezeEnd] = useState("");
  const [gateResult, setGateResult] = useState<{ issueId: string; allowed: boolean; reasons: string[] } | null>(null);

  // Incidents, Alerts, On-Call & Statuspage
  const [integrations, setIntegrations] = useState<AlertIntegration[]>([]);
  const [alerts, setAlerts] = useState<ServiceAlert[]>([]);
  const [oncall, setOncall] = useState<OncallScheduleWithActive[]>([]);
  const [components, setComponents] = useState<StatuspageComponent[]>([]);
  const [intName, setIntName] = useState("");
  const [intProvider, setIntProvider] = useState("prometheus");
  const [compName, setCompName] = useState("");
  const [compDesc, setCompDesc] = useState("");

  // Problems
  const [problems, setProblems] = useState<ProblemRecordItem[]>([]);

  const loadTab = useCallback(async () => {
    gateVersion.current++;
    setGateResult(null);
    if (!projectId || !wsId) return;
    try {
      if (tab === "queues") {
        const [q, qi, cr] = await Promise.all([
          serviceDeskApi.queues.list(projectId),
          serviceDeskApi.queues.listIssues(projectId, selectedQueueId ? { queue_id: selectedQueueId } : { preset }),
          serviceDeskApi.cannedResponses.list(projectId),
        ]);
        setQueues(q);
        setQueueIssues(qi);
        setCanned(cr);
      } else if (tab === "portal") {
        const [cfg, rts, orgs] = await Promise.all([
          serviceDeskApi.portalConfig.get(projectId),
          serviceDeskApi.requestTypes.list(projectId),
          serviceDeskApi.customerOrgs.list(wsId),
        ]);
        setPortalCfg(cfg);
        setRequestTypes(rts);
        setCustomerOrgs(orgs);
      } else if (tab === "slas") {
        const [cals, rules, ev, cs, kb] = await Promise.all([
          serviceDeskApi.slaCalendars.list(projectId),
          serviceDeskApi.slaRules.list(projectId),
          serviceDeskApi.slaRules.evaluate(projectId),
          serviceDeskApi.csat.summary(projectId),
          serviceDeskApi.kbAnalytics(projectId),
        ]);
        setCalendars(cals);
        setSlaRules(rules);
        setSlaEval(ev);
        setCsatSummary(cs);
        setKbStats(kb);
      } else if (tab === "changes") {
        const [apps, chgs, frz] = await Promise.all([
          serviceDeskApi.approvals.listProject(projectId),
          serviceDeskApi.changes.list(projectId),
          serviceDeskApi.changes.listFreezes(projectId),
        ]);
        setApprovals(apps);
        setChanges(chgs);
        setFreezes(frz);
      } else if (tab === "incidents") {
        const [ints, alts, onc, comps] = await Promise.all([
          serviceDeskApi.incidents.listIntegrations(projectId),
          serviceDeskApi.incidents.listAlerts(projectId),
          serviceDeskApi.incidents.listOncall(projectId),
          serviceDeskApi.incidents.listComponents(projectId),
        ]);
        setIntegrations(ints);
        setAlerts(alts);
        setOncall(onc);
        setComponents(comps);
      } else if (tab === "problems") {
        const probs = await serviceDeskApi.problems.list(projectId);
        setProblems(probs);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to load Service Desk data", "error");
    }
  }, [projectId, wsId, tab, preset, selectedQueueId, toast]);

  useEffect(() => {
    void loadTab();
  }, [loadTab]);

  if (!projectId || !wsId) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        Select a project to manage Service Desk, Customer Portal, SLAs, and ITIL workflows.
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
            <Headphones className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-foreground">Service Desk & ITIL</h1>
            <p className="text-sm text-muted-foreground">
              Customer Portal, Queues, Business-Hours SLAs, CSAT, Approvals, Change Calendar, Alerts, On-Call & Problems for{" "}
              <span className="font-semibold text-foreground">{currentProject.name}</span>.
            </p>
          </div>
        </div>
        {portalCfg?.enabled && (
          <div className="flex items-center gap-2">
            <Link
              to={`/portal/${portalCfg.slug}`}
              target="_blank"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-primary hover:bg-secondary"
            >
              Open Customer Portal <ExternalLink className="h-3.5 w-3.5" />
            </Link>
            <Link
              to={`/status/${portalCfg.slug}`}
              target="_blank"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-secondary"
            >
              Statuspage <Activity className="h-3.5 w-3.5" />
            </Link>
          </div>
        )}
      </header>

      <nav aria-label="Service Desk sections" className="flex flex-wrap gap-1.5 border-b border-border pb-2">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            type="button"
            key={id}
            onClick={() => setTab(id)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
              tab === id
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-secondary hover:text-foreground",
            )}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            {label}
          </button>
        ))}
      </nav>

      {/* TAB 1: QUEUES & CANNED RESPONSES */}
      {tab === "queues" && (
        <div className="grid gap-6 lg:grid-cols-3">
          <aside className="space-y-4">
            <section className="space-y-2 rounded-xl border border-border bg-card p-4">
              <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Built-in Queues</h2>
              {[
                { key: "all", label: "All Open Requests" },
                { key: "unassigned", label: "Unassigned" },
                { key: "mine", label: "Assigned to Me" },
                { key: "urgent", label: "Urgent Priority" },
                { key: "waiting_customer", label: "Waiting for Customer" },
              ].map((q) => (
                <button
                  type="button"
                  key={q.key}
                  onClick={() => {
                    setSelectedQueueId(undefined);
                    setPreset(q.key);
                  }}
                  className={cn(
                    "w-full rounded-lg px-3 py-2 text-left text-sm font-medium",
                    !selectedQueueId && preset === q.key
                      ? "bg-primary/10 text-primary"
                      : "text-foreground hover:bg-secondary/50",
                  )}
                >
                  {q.label}
                </button>
              ))}

              <h2 className="pt-3 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Custom Queues ({queues.length})
              </h2>
              {queues.map((q) => (
                <div key={q.id} className="flex items-center justify-between gap-1">
                  <button
                    type="button"
                    onClick={() => setSelectedQueueId(q.id)}
                    className={cn(
                      "flex-1 rounded-lg px-3 py-1.5 text-left text-sm",
                      selectedQueueId === q.id ? "bg-primary/10 font-semibold text-primary" : "hover:bg-secondary/50",
                    )}
                  >
                    {q.name}{" "}
                    <span className="text-[11px] text-muted-foreground">({q.auto_assign_mode})</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete queue ${q.name}`}
                    onClick={() => void serviceDeskApi.queues.delete(projectId, q.id).then(loadTab)}
                    className="p-1 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newQueueName.trim()) return;
                  void serviceDeskApi.queues
                    .create(projectId, { name: newQueueName.trim(), auto_assign_mode: newQueueMode, assignee_pool: newQueueMode === "manual" ? [] : agentIds })
                    .then(() => {
                      setNewQueueName("");
                      setAgentIds([]);
                      toast("Queue created", "success");
                      return loadTab();
                    }).catch(err => toast(err.message, "error"));
                }}
                className="space-y-2 border-t border-border pt-3"
              >
                <input
                  type="text"
                  aria-label="New queue name"
                  value={newQueueName}
                  onChange={(e) => setNewQueueName(e.target.value)}
                  placeholder="New queue name…"
                  className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
                />
                <SelectBox
                  fullWidth
                  size="sm"
                  aria-label="Auto assignment mode"
                  value={newQueueMode}
                  onChange={(e) => setNewQueueMode(e.target.value)}
                >
                  <option value="manual">Manual assignment</option>
                  <option value="round_robin">Round-robin auto-assign</option>
                  <option value="least_loaded">Least-loaded auto-assign</option>
                </SelectBox>
                {newQueueMode !== "manual" && (
                  <fieldset className="max-h-40 overflow-auto text-xs">
                    <legend className="font-semibold">Agents with project access</legend>
                    {agents.isError && <p role="alert">Could not load agents.</p>}
                    {agents.data?.filter(m => m.role !== "Viewer").map(m => (
                      <label key={m.user_id} className="flex items-center gap-2 py-1">
                        <input type="checkbox" checked={agentIds.includes(m.user_id)}
                          onChange={e => setAgentIds(e.target.checked ? [...agentIds, m.user_id] : agentIds.filter(id => id !== m.user_id))} />
                        {m.name}
                      </label>
                    ))}
                  </fieldset>
                )}
                <Button type="submit" size="sm" className="w-full" disabled={newQueueMode !== "manual" && !agentIds.length}>
                  <Plus className="mr-1 h-3.5 w-3.5" /> Add Queue
                </Button>
              </form>
            </section>
          </aside>

          <div className="space-y-6 lg:col-span-2">
            <section className="rounded-xl border border-border bg-card">
              <div className="border-b border-border px-4 py-3 text-sm font-semibold">
                Queue Items ({queueIssues.length})
              </div>
              {queueIssues.length === 0 ? (
                <p className="p-6 text-center text-sm text-muted-foreground">No open requests in this queue.</p>
              ) : (
                <div className="divide-y divide-border">
                  {queueIssues.map((item) => (
                    <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Link to={`/issues/${item.id}`} className="font-mono text-xs font-semibold text-primary hover:underline">
                            {item.identifier}
                          </Link>
                          <span className="font-medium text-foreground">{item.title}</span>
                        </div>
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          {item.status_name} · {item.priority}
                          {item.customer_org_name ? ` · ${item.customer_org_name}` : ""}
                          {item.reporter_email ? ` · ${item.reporter_email}` : ""}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-secondary px-2 py-0.5 text-xs">
                          {item.assignee_name ?? "Unassigned"}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            void serviceDeskApi.csat
                              .createForIssue(projectId, item.id)
                              .then(async (res) => {
                                const url = `${window.location.origin}/csat/${res.token}`;
                                let copied = false;
                                try {
                                  if (navigator.clipboard?.writeText) {
                                    await navigator.clipboard.writeText(url);
                                    copied = true;
                                  }
                                } catch {
                                  copied = false;
                                }
                                toast(
                                  copied ? "CSAT survey link copied to clipboard." : "CSAT survey link created.",
                                  "success",
                                  {
                                    actionLabel: "Open",
                                    onAction: () => window.open(url, "_blank", "noopener,noreferrer"),
                                  },
                                );
                              })
                          }
                        >
                          <Star className="mr-1 h-3 w-3" /> Send CSAT
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="space-y-3 rounded-xl border border-border bg-card p-4">
              <h2 className="text-sm font-semibold">Canned Responses ({canned.length})</h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newCannedTitle.trim() || !newCannedBody.trim()) return;
                  void serviceDeskApi.cannedResponses
                    .create(projectId, {
                      title: newCannedTitle.trim(),
                      shortcut: newCannedShortcut.trim() || undefined,
                      body: newCannedBody.trim(),
                    })
                    .then(() => {
                      setNewCannedTitle("");
                      setNewCannedShortcut("");
                      setNewCannedBody("");
                      toast("Canned response saved", "success");
                      return loadTab();
                    });
                }}
                className="grid gap-2 sm:grid-cols-2"
              >
                <input
                  type="text"
                  required
                  aria-label="Canned response title"
                  value={newCannedTitle}
                  onChange={(e) => setNewCannedTitle(e.target.value)}
                  placeholder="Title (e.g. Password reset steps)"
                  className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  aria-label="Shortcut"
                  value={newCannedShortcut}
                  onChange={(e) => setNewCannedShortcut(e.target.value)}
                  placeholder="Shortcut (e.g. /reset)"
                  className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
                />
                <textarea
                  rows={2}
                  required
                  aria-label="Canned response body"
                  value={newCannedBody}
                  onChange={(e) => setNewCannedBody(e.target.value)}
                  placeholder="Reply body (supports {{issue_key}}, {{reporter_name}})…"
                  className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs sm:col-span-2"
                />
                <div className="sm:col-span-2 flex justify-end">
                  <Button type="submit" size="sm">Save Template</Button>
                </div>
              </form>
              <div className="divide-y divide-border">
                {canned.map((c) => (
                  <div key={c.id} className="flex items-start justify-between gap-3 py-2 text-xs">
                    <div>
                      <div className="font-semibold text-foreground">
                        {c.title} {c.shortcut && <code className="ml-1 rounded bg-secondary px-1">{c.shortcut}</code>}
                      </div>
                      <p className="mt-0.5 text-muted-foreground">{c.body}</p>
                    </div>
                    <button
                      type="button"
                      aria-label={`Delete ${c.title}`}
                      onClick={() => void serviceDeskApi.cannedResponses.delete(projectId, c.id).then(loadTab)}
                      className="p-1 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* TAB 2: PORTAL, REQUEST TYPES & CUSTOMER ORGS */}
      {tab === "portal" && portalCfg && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-3 rounded-xl border border-border bg-card p-5">
            <h2 className="text-sm font-semibold">Branded Customer Help Center</h2>
            <div className="grid gap-3">
              <label className="text-xs font-medium text-muted-foreground">
                Portal Title
                <input
                  type="text"
                  value={portalCfg.title}
                  onChange={(e) => setPortalCfg({ ...portalCfg, title: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-1.5 text-sm text-foreground"
                />
              </label>
              <label className="text-xs font-medium text-muted-foreground">
                Public URL Slug (`/portal/{portalCfg.slug}`)
                <input
                  type="text"
                  value={portalCfg.slug}
                  onChange={(e) => setPortalCfg({ ...portalCfg, slug: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-1.5 text-sm text-foreground"
                />
              </label>
              <label className="text-xs font-medium text-muted-foreground">
                Welcome Message
                <textarea
                  rows={2}
                  value={portalCfg.welcome_message ?? ""}
                  onChange={(e) => setPortalCfg({ ...portalCfg, welcome_message: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-1.5 text-sm text-foreground"
                />
              </label>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={portalCfg.enabled}
                    onChange={(e) => setPortalCfg({ ...portalCfg, enabled: e.target.checked })}
                  />
                  Portal Enabled
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={portalCfg.allow_signup}
                    onChange={(e) => setPortalCfg({ ...portalCfg, allow_signup: e.target.checked })}
                  />
                  Allow Customer Signup
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={portalCfg.kb_enabled}
                    onChange={(e) => setPortalCfg({ ...portalCfg, kb_enabled: e.target.checked })}
                  />
                  Knowledge Base Deflection
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={portalCfg.virtual_agent_enabled}
                    onChange={(e) => setPortalCfg({ ...portalCfg, virtual_agent_enabled: e.target.checked })}
                  />
                  Virtual Support Assistant
                </label>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={() =>
                  void serviceDeskApi.portalConfig
                    .save(projectId, portalCfg)
                    .then((saved) => {
                      setPortalCfg(saved);
                      toast("Customer Portal settings saved", "success");
                    })
                    .catch((err) => toast(err instanceof Error ? err.message : "Save failed", "error"))
                }
              >
                Save Portal Settings
              </Button>
            </div>
          </section>

          <section className="space-y-3 rounded-xl border border-border bg-card p-5">
            <h2 className="text-sm font-semibold">Customer Organizations ({customerOrgs.length})</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newOrgName.trim()) return;
                const domains = newOrgDomains
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean);
                void serviceDeskApi.customerOrgs
                  .create(wsId, { name: newOrgName.trim(), domains, sla_tier: newOrgTier })
                  .then(() => {
                    setNewOrgName("");
                    setNewOrgDomains("");
                    toast("Customer organization created", "success");
                    return loadTab();
                  });
              }}
              className="grid gap-2 sm:grid-cols-2"
            >
              <input
                type="text"
                required
                aria-label="Organization name"
                value={newOrgName}
                onChange={(e) => setNewOrgName(e.target.value)}
                placeholder="Acme Corp"
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                aria-label="Email domains"
                value={newOrgDomains}
                onChange={(e) => setNewOrgDomains(e.target.value)}
                placeholder="acme.com, acme.io"
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
              />
              <SelectBox
                fullWidth
                size="sm"
                aria-label="SLA tier"
                value={newOrgTier}
                onChange={(e) => setNewOrgTier(e.target.value)}
              >
                <option value="standard">Standard SLA</option>
                <option value="gold">Gold SLA</option>
                <option value="enterprise">Enterprise SLA</option>
              </SelectBox>
              <Button type="submit" size="sm">Add Organization</Button>
            </form>
            <div className="divide-y divide-border">
              {customerOrgs.map((org) => (
                <div key={org.id} className="flex items-center justify-between py-2 text-xs">
                  <div>
                    <span className="font-semibold text-foreground">{org.name}</span>{" "}
                    <span className="rounded bg-primary/10 px-1.5 py-0.5 text-primary uppercase">{org.sla_tier}</span>
                    <div className="text-muted-foreground">{org.domains.join(", ") || "No auto-matched domains"}</div>
                  </div>
                  <button
                    type="button"
                    aria-label={`Delete org ${org.name}`}
                    onClick={() => void serviceDeskApi.customerOrgs.delete(wsId, org.id).then(loadTab)}
                    className="p-1 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-3 rounded-xl border border-border bg-card p-5 lg:col-span-2">
            <h2 className="text-sm font-semibold">Request Types & Dynamic Conditional Forms ({requestTypes.length})</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newRtName.trim()) return;
                let parsed = [];
                try {
                  parsed = JSON.parse(newRtSchema || "[]");
                } catch {
                  toast("Fields schema must be valid JSON array", "error");
                  return;
                }
                void serviceDeskApi.requestTypes
                  .create(projectId, {
                    category: newRtCat.trim() || "General",
                    name: newRtName.trim(),
                    description: newRtDesc.trim() || undefined,
                    fields_schema: parsed,
                  })
                  .then(() => {
                    setNewRtName("");
                    setNewRtDesc("");
                    setNewRtSchema("[]");
                    toast("Request type created", "success");
                    return loadTab();
                  });
              }}
              className="grid gap-2 sm:grid-cols-3"
            >
              <input
                type="text"
                aria-label="Category"
                value={newRtCat}
                onChange={(e) => setNewRtCat(e.target.value)}
                placeholder="Category (e.g. IT Help, Access)"
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                required
                aria-label="Request type name"
                value={newRtName}
                onChange={(e) => setNewRtName(e.target.value)}
                placeholder="Name (e.g. Request VPN Access)"
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                aria-label="Request type description"
                value={newRtDesc}
                onChange={(e) => setNewRtDesc(e.target.value)}
                placeholder="Short description"
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
              />
              <textarea
                rows={2}
                aria-label="Dynamic fields JSON schema"
                value={newRtSchema}
                onChange={(e) => setNewRtSchema(e.target.value)}
                placeholder='[{"key":"env","label":"Environment","type":"select","options":["Prod","Staging"],"required":true}]'
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-xs sm:col-span-3"
              />
              <div className="sm:col-span-3 flex justify-end">
                <Button type="submit" size="sm">Create Request Type</Button>
              </div>
            </form>
            <div className="divide-y divide-border">
              {requestTypes.map((rt) => (
                <div key={rt.id} className="flex items-center justify-between py-2 text-xs">
                  <div>
                    <span className="rounded bg-secondary px-1.5 py-0.5 font-medium">{rt.category}</span>{" "}
                    <span className="font-semibold text-foreground">{rt.name}</span>{" "}
                    <span className="text-muted-foreground">({Array.isArray(rt.fields_schema) ? rt.fields_schema.length : 0} custom fields)</span>
                  </div>
                  <button
                    type="button"
                    aria-label={`Delete ${rt.name}`}
                    onClick={() => void serviceDeskApi.requestTypes.delete(projectId, rt.id).then(loadTab)}
                    className="p-1 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: BUSINESS-HOURS SLAS, CSAT & KB ANALYTICS */}
      {tab === "slas" && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-4">
            <div className="rounded-xl border border-border bg-card p-4">
              <div className="text-xs text-muted-foreground">SLA Compliance</div>
              <div className="mt-1 text-2xl font-bold text-foreground">{slaEval?.compliance_percent ?? 100}%</div>
              <div className="text-xs text-muted-foreground">
                {slaEval?.breached ?? 0} breached · {slaEval?.paused ?? 0} paused
              </div>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <div className="text-xs text-muted-foreground">CSAT Average</div>
              <div className="mt-1 text-2xl font-bold text-foreground">{csatSummary?.average_rating ?? 0} / 5</div>
              <div className="text-xs text-muted-foreground">
                {csatSummary?.positive_percent ?? 0}% positive ({csatSummary?.total_responses ?? 0} replies)
              </div>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <div className="text-xs text-muted-foreground">KB Deflection (30d)</div>
              <div className="mt-1 text-2xl font-bold text-foreground">{kbStats?.deflection_rate_percent ?? 0}%</div>
              <div className="text-xs text-muted-foreground">
                {kbStats?.total_deflected ?? 0} / {kbStats?.total_queries ?? 0} queries deflected
              </div>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <div className="text-xs text-muted-foreground">Active SLA Rules</div>
              <div className="mt-1 text-2xl font-bold text-foreground">{slaRules.length}</div>
              <div className="text-xs text-muted-foreground">{calendars.length} business calendars</div>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <section className="space-y-3 rounded-xl border border-border bg-card p-4">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold">
                <CalendarClock className="h-4 w-4 text-primary" /> Business-Hours Calendars
              </h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!calName.trim()) return;
                  void serviceDeskApi.slaCalendars
                    .create(projectId, { name: calName.trim(), start_hour: calStart, end_hour: calEnd, is_default: calendars.length === 0 })
                    .then(() => {
                      setCalName("");
                      toast("SLA calendar added", "success");
                      return loadTab();
                    });
                }}
                className="grid gap-2 sm:grid-cols-3"
              >
                <input
                  type="text"
                  required
                  aria-label="Calendar name"
                  value={calName}
                  onChange={(e) => setCalName(e.target.value)}
                  placeholder="Mon-Fri 9-5 UTC"
                  className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
                />
                <input
                  type="number"
                  min={0}
                  max={23}
                  aria-label="Start hour"
                  value={calStart}
                  onChange={(e) => setCalStart(Number(e.target.value))}
                  className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
                />
                <input
                  type="number"
                  min={1}
                  max={24}
                  aria-label="End hour"
                  value={calEnd}
                  onChange={(e) => setCalEnd(Number(e.target.value))}
                  className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
                />
                <div className="sm:col-span-3 flex justify-end">
                  <Button type="submit" size="sm">Add Calendar</Button>
                </div>
              </form>
              {calendars.map((c) => (
                <div key={c.id} className="flex items-center justify-between border-t border-border pt-2 text-xs">
                  <span>
                    <strong>{c.name}</strong> ({c.start_hour}:00–{c.end_hour}:00 {c.timezone})
                  </span>
                  <button
                    type="button"
                    aria-label={`Delete calendar ${c.name}`}
                    onClick={() => void serviceDeskApi.slaCalendars.delete(projectId, c.id).then(loadTab)}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </section>

            <section className="space-y-3 rounded-xl border border-border bg-card p-4">
              <h2 className="text-sm font-semibold">Condition-Based SLA Rules (with Pause on Status)</h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!ruleName.trim()) return;
                  void serviceDeskApi.slaRules
                    .create(projectId, {
                      name: ruleName.trim(),
                      calendar_id: calendars[0]?.id ?? null,
                      match_priority: rulePriority,
                      first_response_minutes: ruleFirstMin,
                      resolution_minutes: ruleResMin,
                    })
                    .then(() => {
                      setRuleName("");
                      toast("SLA rule added", "success");
                      return loadTab();
                    });
                }}
                className="grid gap-2 sm:grid-cols-2"
              >
                <input
                  type="text"
                  required
                  aria-label="SLA rule name"
                  value={ruleName}
                  onChange={(e) => setRuleName(e.target.value)}
                  placeholder="Rule name (e.g. High Priority 4h)"
                  className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
                />
                <SelectBox
                  fullWidth
                  size="sm"
                  aria-label="Match priority"
                  value={rulePriority}
                  onChange={(e) => setRulePriority(e.target.value)}
                >
                  <option value="Urgent">Urgent</option>
                  <option value="High">High</option>
                  <option value="Medium">Medium</option>
                  <option value="Low">Low</option>
                </SelectBox>
                <input
                  type="number"
                  min={1}
                  aria-label="First response minutes"
                  value={ruleFirstMin}
                  onChange={(e) => setRuleFirstMin(Number(e.target.value))}
                  placeholder="First response (min)"
                  className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
                />
                <input
                  type="number"
                  min={1}
                  aria-label="Resolution minutes"
                  value={ruleResMin}
                  onChange={(e) => setRuleResMin(Number(e.target.value))}
                  placeholder="Resolution (min)"
                  className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
                />
                <div className="sm:col-span-2 flex justify-end">
                  <Button type="submit" size="sm">Add SLA Rule</Button>
                </div>
              </form>
              {slaRules.map((r) => (
                <div key={r.id} className="flex items-center justify-between border-t border-border pt-2 text-xs">
                  <span>
                    <strong>{r.name}</strong> · {r.match_priority ?? "Any"} · {r.first_response_minutes}m / {r.resolution_minutes}m
                  </span>
                  <button
                    type="button"
                    aria-label={`Delete rule ${r.name}`}
                    onClick={() => void serviceDeskApi.slaRules.delete(projectId, r.id).then(loadTab)}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </section>
          </div>

          {slaEval && slaEval.items.length > 0 && (
            <section className="rounded-xl border border-border bg-card">
              <div className="border-b border-border px-4 py-3 text-sm font-semibold">Live SLA Tracking</div>
              <div className="divide-y divide-border">
                {slaEval.items.map((item) => (
                  <div key={item.issue_id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
                    <div>
                      <span className="font-mono font-semibold text-primary">{item.identifier}</span>{" "}
                      <span className="font-medium text-foreground">{item.title}</span>{" "}
                      <span className="text-muted-foreground">({item.rule_name} · {item.elapsed_minutes}m / {item.target_minutes}m)</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={cn(
                        "rounded-full px-2 py-0.5 font-semibold uppercase",
                        item.state === "breached" ? "bg-destructive/15 text-destructive" :
                        item.state === "at_risk" ? "bg-amber-500/15 text-amber-700" :
                        item.state === "paused" ? "bg-secondary text-muted-foreground" :
                        "bg-emerald-500/15 text-emerald-700",
                      )}>
                        {item.state}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          void serviceDeskApi.slaRules
                            .togglePause(projectId, item.issue_id, !item.paused)
                            .then(loadTab)
                        }
                      >
                        {item.paused ? <><Play className="mr-1 h-3 w-3" /> Resume</> : <><Pause className="mr-1 h-3 w-3" /> Pause</>}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* TAB 4: APPROVALS, CHANGES & FREEZE WINDOWS */}
      {tab === "changes" && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="space-y-3 rounded-xl border border-border bg-card p-4">
              <h2 className="text-sm font-semibold">Pending & Recent Approvals ({approvals.length})</h2>
              {approvals.length === 0 ? (
                <p className="text-xs text-muted-foreground">No approval gates created yet.</p>
              ) : (
                approvals.map((app) => (
                  <div key={app.id} className="space-y-2 rounded-lg border border-border p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-foreground">{app.title}</span>
                      <span className="rounded-full bg-secondary px-2 py-0.5 font-semibold uppercase">{app.status}</span>
                    </div>
                    <div className="text-muted-foreground">
                      Votes: {app.votes.map((v) => `${v.approver_email} (${v.decision})`).join(", ")}
                    </div>
                    {app.status === "pending" && (
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() =>
                            void serviceDeskApi.approvals
                              .decide(projectId, app.id, { decision: "approved" })
                              .then(() => {
                                toast("Approved", "success");
                                return loadTab();
                              })
                          }
                        >
                          <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Approve
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            void serviceDeskApi.approvals
                              .decide(projectId, app.id, { decision: "declined" })
                              .then(() => {
                                toast("Declined", "info");
                                return loadTab();
                              })
                          }
                        >
                          Decline
                        </Button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </section>

            <section className="space-y-3 rounded-xl border border-border bg-card p-4">
              <h2 className="text-sm font-semibold">Change Freeze & Maintenance Windows ({freezes.length})</h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!freezeName.trim() || !freezeStart || !freezeEnd) return;
                  void serviceDeskApi.changes
                    .createFreeze(projectId, {
                      name: freezeName.trim(),
                      window_type: freezeType,
                      starts_at: new Date(freezeStart).toISOString(),
                      ends_at: new Date(freezeEnd).toISOString(),
                    })
                    .then(() => {
                      setFreezeName("");
                      toast("Window scheduled", "success");
                      return loadTab();
                    });
                }}
                className="grid gap-2 sm:grid-cols-2"
              >
                <input
                  type="text"
                  required
                  aria-label="Window name"
                  value={freezeName}
                  onChange={(e) => setFreezeName(e.target.value)}
                  placeholder="Holiday Freeze / Deploy Window"
                  className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
                />
                <SelectBox
                  fullWidth
                  size="sm"
                  aria-label="Window type"
                  value={freezeType}
                  onChange={(e) => setFreezeType(e.target.value)}
                >
                  <option value="freeze">Change Freeze</option>
                  <option value="maintenance">Maintenance Window</option>
                </SelectBox>
                <DateField
                  label="Window start"
                  hideLabel
                  size="sm"
                  includeTime
                  required
                  placeholder="Starts at…"
                  value={freezeStart}
                  onChange={setFreezeStart}
                />
                <DateField
                  label="Window end"
                  hideLabel
                  size="sm"
                  includeTime
                  required
                  min={freezeStart ? freezeStart.slice(0, 10) : undefined}
                  placeholder="Ends at…"
                  value={freezeEnd}
                  onChange={setFreezeEnd}
                />
                <div className="sm:col-span-2 flex justify-end">
                  <Button type="submit" size="sm">Schedule Window</Button>
                </div>
              </form>
              {freezes.map((f) => (
                <div key={f.id} className="flex items-center justify-between border-t border-border pt-2 text-xs">
                  <span>
                    <strong className="uppercase">{f.window_type}:</strong> {f.name} ({new Date(f.starts_at).toLocaleString()} → {new Date(f.ends_at).toLocaleString()})
                  </span>
                  <button
                    type="button"
                    aria-label={`Delete window ${f.name}`}
                    onClick={() => void serviceDeskApi.changes.deleteFreeze(projectId, f.id).then(loadTab)}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </section>
          </div>

          <section className="rounded-xl border border-border bg-card">
            <div className="border-b border-border px-4 py-3 text-sm font-semibold">Change Calendar & CI/CD Deployment Gates ({changes.length})</div>
            {changes.length === 0 ? (
              <p className="p-6 text-center text-xs text-muted-foreground">No change requests tracked yet.</p>
            ) : (
              <div className="divide-y divide-border">
                {changes.map((ch) => (
                  <div key={ch.issue_id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                    <div>
                      <span className="font-mono font-semibold text-primary">{ch.identifier}</span>{" "}
                      <span className="font-medium text-foreground">{ch.title}</span>
                      <div className="text-muted-foreground">
                        {ch.change_type.toUpperCase()} · Risk: {ch.risk_level} · CAB: {ch.cab_approved ? "Approved" : "Pending"}
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const version = ++gateVersion.current;
                        setGateResult(null);
                        void serviceDeskApi.changes.deploymentGate(projectId, ch.issue_id).then(res => {
                          if (gateVersion.current === version) {
                            setGateResult({ issueId: ch.issue_id, allowed: res.allowed, reasons: res.reasons });
                          }
                        }).catch(err => toast(err.message, "error"));
                      }}
                    >
                      Check Deploy Gate
                    </Button>
                    {gateResult?.issueId === ch.issue_id && (
                      <p role="status" className="w-full">
                        {ch.identifier} · {gateResult.allowed ? "Allowed at last check" : `Blocked — ${gateResult.reasons.join("; ")}`}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <DeploymentGatesPanel projectId={projectId} onChanged={loadTab} />
        </div>
      )}

      {/* TAB 5: ALERTS, ON-CALL & STATUSPAGE */}
      {tab === "incidents" && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="space-y-3 rounded-xl border border-border bg-card p-4">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold">
                <ShieldAlert className="h-4 w-4 text-primary" /> Alert Ingestion Integrations ({integrations.length})
              </h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!intName.trim()) return;
                  void serviceDeskApi.incidents
                    .createIntegration(projectId, { name: intName.trim(), provider: intProvider })
                    .then(() => {
                      setIntName("");
                      toast("Alert webhook integration created", "success");
                      return loadTab();
                    });
                }}
                className="flex flex-wrap gap-2"
              >
                <input
                  type="text"
                  required
                  aria-label="Integration name"
                  value={intName}
                  onChange={(e) => setIntName(e.target.value)}
                  placeholder="Production Prometheus"
                  className="flex-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
                />
                <SelectBox
                  size="sm"
                  aria-label="Alert provider"
                  value={intProvider}
                  onChange={(e) => setIntProvider(e.target.value)}
                >
                  <option value="prometheus">Prometheus</option>
                  <option value="grafana">Grafana</option>
                  <option value="datadog">Datadog</option>
                  <option value="cloudwatch">CloudWatch</option>
                  <option value="generic">Generic Webhook</option>
                </SelectBox>
                <Button type="submit" size="sm">Create</Button>
              </form>
              {integrations.map((intg) => (
                <div key={intg.id} className="space-y-1 border-t border-border pt-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-foreground">{intg.name} ({intg.provider})</span>
                    <button
                      type="button"
                      aria-label={`Delete integration ${intg.name}`}
                      onClick={() => void serviceDeskApi.incidents.deleteIntegration(projectId, intg.id).then(loadTab)}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <code className="block truncate rounded bg-secondary px-2 py-1 text-[11px]">
                    POST /api/v1/public/alerts/{intg.token}
                  </code>
                </div>
              ))}
            </section>

            <section className="space-y-3 rounded-xl border border-border bg-card p-4">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold">
                <Activity className="h-4 w-4 text-primary" /> Public Statuspage Components ({components.length})
              </h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!compName.trim()) return;
                  void serviceDeskApi.incidents
                    .createComponent(projectId, { name: compName.trim(), description: compDesc.trim() || undefined })
                    .then(() => {
                      setCompName("");
                      setCompDesc("");
                      toast("Statuspage component added", "success");
                      return loadTab();
                    });
                }}
                className="flex flex-wrap gap-2"
              >
                <input
                  type="text"
                  required
                  aria-label="Component name"
                  value={compName}
                  onChange={(e) => setCompName(e.target.value)}
                  placeholder="API Gateway / Web App"
                  className="flex-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  aria-label="Component description"
                  value={compDesc}
                  onChange={(e) => setCompDesc(e.target.value)}
                  placeholder="Description"
                  className="flex-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
                />
                <Button type="submit" size="sm">Add</Button>
              </form>
              {components.map((c) => (
                <div key={c.id} className="flex items-center justify-between gap-2 border-t border-border pt-2 text-xs">
                  <span className="font-medium text-foreground">{c.name}</span>
                  <div className="flex items-center gap-1.5">
                    <SelectBox
                      size="sm"
                      aria-label={`Status for ${c.name}`}
                      value={c.status}
                      onChange={(e) =>
                        void serviceDeskApi.incidents
                          .updateComponent(projectId, c.id, { name: c.name, description: c.description ?? undefined, status: e.target.value })
                          .then(loadTab)
                      }
                    >
                      <option value="operational">Operational</option>
                      <option value="degraded">Degraded</option>
                      <option value="partial_outage">Partial Outage</option>
                      <option value="major_outage">Major Outage</option>
                      <option value="maintenance">Maintenance</option>
                    </SelectBox>
                    <button
                      type="button"
                      aria-label={`Delete component ${c.name}`}
                      onClick={() => void serviceDeskApi.incidents.deleteComponent(projectId, c.id).then(loadTab)}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </section>
          </div>

          <section className="rounded-xl border border-border bg-card">
            <div className="border-b border-border px-4 py-3 text-sm font-semibold">
              Ingested Alerts ({alerts.length}) · On-Call Schedules ({oncall.length})
            </div>
            {alerts.length === 0 ? (
              <p className="p-6 text-center text-xs text-muted-foreground">No alerts received yet. Post a Prometheus/Grafana/Datadog payload to your integration URL.</p>
            ) : (
              <div className="divide-y divide-border">
                {alerts.map((a) => (
                  <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                    <div>
                      <span className="rounded bg-destructive/15 px-1.5 py-0.5 font-semibold uppercase text-destructive">{a.severity}</span>{" "}
                      <span className="font-semibold text-foreground">{a.title}</span>{" "}
                      <span className="text-muted-foreground">×{a.occurrence_count} · {a.source} · {formatRelativeTime(a.last_seen_at)}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {a.status === "open" && (
                        <Button type="button" size="sm" variant="outline" onClick={() => void serviceDeskApi.incidents.ackAlert(projectId, a.id).then(loadTab)}>
                          Acknowledge
                        </Button>
                      )}
                      {a.status !== "resolved" && (
                        <Button type="button" size="sm" onClick={() => void serviceDeskApi.incidents.resolveAlert(projectId, a.id).then(loadTab)}>
                          Resolve
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 6: PROBLEM MANAGEMENT */}
      {tab === "problems" && (
        <section className="rounded-xl border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold">
              <Layers className="h-4 w-4 text-primary" /> Problem Records & Known Errors ({problems.length})
            </h2>
          </div>
          {problems.length === 0 ? (
            <p className="p-6 text-center text-xs text-muted-foreground">
              No problem records yet. Mark an issue as a Problem via API or link recurring incidents to track root cause, workarounds, and one-click bulk resolution.
            </p>
          ) : (
            <div className="divide-y divide-border">
              {problems.map((p) => (
                <div key={p.issue_id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                  <div className="space-y-1">
                    <div>
                      <Link to={`/issues/${p.issue_id}`} className="font-mono font-semibold text-primary hover:underline">
                        {p.identifier}
                      </Link>{" "}
                      <span className="font-semibold text-foreground">{p.title}</span>{" "}
                      {p.known_error && <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-700">Known Error</span>}
                    </div>
                    {p.root_cause && <div className="text-muted-foreground"><strong>Root cause:</strong> {p.root_cause}</div>}
                    {p.workaround && <div className="text-muted-foreground"><strong>Workaround:</strong> {p.workaround}</div>}
                    <div className="text-muted-foreground">{p.linked_incident_count} linked incident(s)</div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() =>
                      void serviceDeskApi.problems
                        .resolveAll(projectId, p.issue_id)
                        .then((res) => {
                          toast(`Problem & ${res.resolved_incidents} linked incident(s) resolved`, "success");
                          return loadTab();
                        })
                    }
                  >
                    Resolve Problem & Linked Incidents
                  </Button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
