import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  Bot,
  Building2,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileText,
  Film,
  Image as ImageIcon,
  LifeBuoy,
  Lock,
  LogIn,
  LogOut,
  Mail,
  MessageSquare,
  Paperclip,
  Pencil,
  RotateCcw,
  Search,
  Send,
  Star,
  Trash2,
  User as UserIcon,
  X,
} from "lucide-react";
import { useToast } from "../components/ui/Toast";
import {
  type DynamicFormField,
  type KbArticleSuggestion,
  type PortalCustomerProfile,
  type PortalRequestDetail,
  type PortalRequestSummary,
  type PublicPortalInfo,
  type ServiceRequestType,
  serviceDeskApi,
} from "../lib/serviceDeskApi";
import { Button } from "../components/ui/Button";
import { DateField } from "../components/ui/DateField";
import { SelectBox } from "../components/ui/SelectBox";
import { Markdown } from "../components/MarkdownEditor";
import { useDocumentMeta } from "../lib/useDocumentMeta";
import { cn, formatRelativeTime } from "../lib/utils";

function tokenKey(slug: string) {
  return `kanbrix-portal-token-${slug}`;
}

export function CustomerPortalPage() {
  const { slug = "" } = useParams();
  const { toast } = useToast();
  const [portal, setPortal] = useState<PublicPortalInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useDocumentMeta({
    title: portal ? `${portal.title} | Kanbrix Help Center` : "Help Center | Kanbrix",
    description:
      portal?.welcome_message ||
      "Submit support requests, browse Knowledge Base articles, and track ticket progress.",
    canonicalPath: slug ? `/portal/${encodeURIComponent(slug)}` : undefined,
  });

  const [token, setToken] = useState<string>(() => localStorage.getItem(tokenKey(slug)) ?? "");
  const [customer, setCustomer] = useState<PortalCustomerProfile | null>(null);
  const [authMode, setAuthMode] = useState<"none" | "login" | "register">("none");
  const [authName, setAuthName] = useState("");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authConfirmPassword, setAuthConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");

  const [params, setParams] = useSearchParams();
  const requestId = params.get("request");
  const activeTab = requestId || params.get("tab") === "requests" ? "requests" : "submit";
  const [requestMessage, setRequestMessage] = useState("");
  const [receiptId, setReceiptId] = useState("");
  const [selectedType, setSelectedType] = useState<ServiceRequestType | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [anonName, setAnonName] = useState("");
  const [anonEmail, setAnonEmail] = useState("");
  const [answers, setAnswers] = useState<Record<string, string | boolean>>({});
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);
  const [savedRequest, setSavedRequest] = useState<Awaited<ReturnType<typeof serviceDeskApi.publicPortal.createRequest>> | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [kbQuery, setKbQuery] = useState("");
  const [kbSuggestions, setKbSuggestions] = useState<KbArticleSuggestion[]>([]);
  const [vaAnswer, setVaAnswer] = useState<{ answer: string; should_escalate: boolean } | null>(null);
  const [vaBusy, setVaBusy] = useState(false);
  const [deflectedNotice, setDeflectedNotice] = useState(false);

  const [requests, setRequests] = useState<PortalRequestSummary[]>([]);
  const [includeOrg, setIncludeOrg] = useState(false);
  const [selectedReq, setSelectedReq] = useState<PortalRequestDetail | null>(null);
  const [replyBody, setReplyBody] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);
  const [uploadingDetailFile, setUploadingDetailFile] = useState(false);
  const [confirmDeleteAttId, setConfirmDeleteAttId] = useState<string | null>(null);
  const [deletingAttId, setDeletingAttId] = useState<string | null>(null);
  const [editingReq, setEditingReq] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [savingReqEdit, setSavingReqEdit] = useState(false);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editCommentBody, setEditCommentBody] = useState("");
  const [savingCommentEdit, setSavingCommentEdit] = useState(false);

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const addPendingFiles = (files: FileList | File[]) => {
    const incoming = Array.from(files).filter((f) => f.size > 0);
    if (incoming.length === 0) return;
    setPendingFiles((prev) => {
      const seen = new Set(prev.map((f) => `${f.name}-${f.size}-${f.lastModified}`));
      const unique = incoming.filter((f) => !seen.has(`${f.name}-${f.size}-${f.lastModified}`));
      return [...prev, ...unique];
    });
  };

  const handlePasteFiles = (e: React.ClipboardEvent) => {
    const files: File[] = [];
    for (const item of Array.from(e.clipboardData.items)) {
      if (item.kind === "file") {
        const f = item.getAsFile();
        if (f) {
          const named =
            f.name && f.name !== "image.png"
              ? f
              : new File([f], `screenshot-${Date.now()}.png`, { type: f.type || "image/png" });
          files.push(named);
        }
      }
    }
    if (files.length > 0) addPendingFiles(files);
  };

  useEffect(() => {
    let active = true;
    setSavedRequest(null);
    setPendingFiles([]);
    setSubmitSuccess(null);
    setLoading(true);
    serviceDeskApi.publicPortal
      .get(slug)
      .then((data) => {
        if (!active) return;
        setPortal(data);
        setSelectedType(data.request_types[0] ?? null);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Portal unavailable");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug]);

  useEffect(() => {
    if (!token || !slug) {
      setCustomer(null);
      return;
    }
    serviceDeskApi.publicPortal
      .me(slug, token)
      .then((prof) => setCustomer(prof))
      .catch(() => {
        localStorage.removeItem(tokenKey(slug));
        setToken("");
        setCustomer(null);
      });
  }, [slug, token]);

  useEffect(() => {
    if (!token || !slug || !customer || activeTab !== "requests") return;
    void serviceDeskApi.publicPortal
      .listRequests(slug, token, includeOrg)
      .then(setRequests)
      .catch(() => setRequests([]));
  }, [slug, token, customer, activeTab, includeOrg]);

  useEffect(() => {
    if (!portal?.kb_enabled || kbQuery.trim().length < 2) {
      setKbSuggestions([]);
      return;
    }
    const timer = window.setTimeout(() => {
      void serviceDeskApi.publicPortal
        .kbSuggest(slug, kbQuery.trim())
        .then(setKbSuggestions)
        .catch(() => setKbSuggestions([]));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [slug, kbQuery, portal?.kb_enabled]);

  const groupedTypes = useMemo(() => {
    const map = new Map<string, ServiceRequestType[]>();
    for (const rt of portal?.request_types ?? []) {
      const list = map.get(rt.category) ?? [];
      list.push(rt);
      map.set(rt.category, list);
    }
    return [...map.entries()];
  }, [portal]);

  const visibleFields: DynamicFormField[] = useMemo(() => {
    const fields = Array.isArray(selectedType?.fields_schema) ? selectedType.fields_schema : [];
    return fields.filter((field) => {
      if (!field.show_when) return true;
      return answers[field.show_when.field] === field.show_when.equals;
    });
  }, [selectedType, answers]);

  const openAuthModal = (mode: "login" | "register") => {
    setAuthError("");
    setShowPassword(false);
    setAuthPassword("");
    setAuthConfirmPassword("");
    setAuthMode(mode);
  };

  useEffect(() => {
    if (authMode === "none") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAuthMode("none");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [authMode]);

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError("");
    if (authMode === "register") {
      if (authName.trim().length < 2) {
        setAuthError("Please enter your full name.");
        return;
      }
      if (authPassword.length < 8) {
        setAuthError("Password must be at least 8 characters.");
        return;
      }
      if (authPassword !== authConfirmPassword) {
        setAuthError("Passwords do not match.");
        return;
      }
    }
    setAuthBusy(true);
    try {
      const res =
        authMode === "register"
          ? await serviceDeskApi.publicPortal.register(slug, {
              name: authName.trim(),
              email: authEmail.trim(),
              password: authPassword,
            })
          : await serviceDeskApi.publicPortal.login(slug, {
              email: authEmail.trim(),
              password: authPassword,
            });
      localStorage.setItem(tokenKey(slug), res.token);
      setToken(res.token);
      setCustomer(res.customer);
      const created = authMode === "register";
      setAuthMode("none");
      setAuthPassword("");
      setAuthConfirmPassword("");
      toast(
        created ? `Account created! Welcome, ${res.customer.name}.` : `Welcome back, ${res.customer.name}!`,
        "success",
      );
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    if (token) {
      await serviceDeskApi.publicPortal.logout(slug, token).catch(() => undefined);
    }
    localStorage.removeItem(tokenKey(slug));
    setToken("");
    setCustomer(null);
    setSelectedReq(null);
    setRequests([]);
  };

  const handleAskVirtualAgent = async () => {
    if (!kbQuery.trim() || vaBusy) return;
    setVaBusy(true);
    setDeflectedNotice(false);
    try {
      const res = await serviceDeskApi.publicPortal.virtualAgentAsk(slug, {
        question: kbQuery.trim(),
        customer_email: customer?.email,
      });
      setVaAnswer({ answer: res.answer, should_escalate: res.should_escalate });
      if (res.articles.length > 0) setKbSuggestions(res.articles);
    } catch {
      setVaAnswer({
        answer: "Unable to query the assistant right now. You can raise a support request below.",
        should_escalate: true,
      });
    } finally {
      setVaBusy(false);
    }
  };

  const handleMarkDeflected = async (docId?: string) => {
    await serviceDeskApi.publicPortal
      .kbDeflect(slug, {
        query: kbQuery.trim() || title.trim() || "help",
        doc_id: docId,
        customer_email: customer?.email,
        deflected: true,
      })
      .catch(() => undefined);
    setDeflectedNotice(true);
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!savedRequest && !title.trim()) || submitting) return;
    if (pendingFiles.some(file => file.size > 100 * 1024 * 1024 || new TextEncoder().encode(file.name).length > 255)) {
      setError("Remove files larger than 100 MiB or with filenames longer than 255 bytes.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      if (!savedRequest) {
        setSubmitSuccess(null);
        setReceiptId("");
      }
      const res = savedRequest ?? await serviceDeskApi.publicPortal.createRequest(
        slug,
        {
          request_type_id: selectedType?.id,
          title: title.trim(),
          description: description.trim() || undefined,
          reporter_email: customer ? undefined : anonEmail.trim() || undefined,
          reporter_name: customer ? undefined : anonName.trim() || undefined,
          form_answers: answers,
        },
        token || undefined,
      );
      setSavedRequest(res);
      if (customer || anonEmail.trim()) setReceiptId(res.id);
      setSubmitSuccess(`Request ${res.identifier} created (${res.status_name}).`);
      for (const file of pendingFiles) {
        await serviceDeskApi.publicPortal.uploadAttachment(slug, res.id, file, {
          token: token || undefined,
          uploadToken: res.upload_token,
        });
        setPendingFiles(files => files.filter(f => f !== file));
      }
      setSavedRequest(null);
      setTitle("");
      setDescription("");
      setAnswers({});
      setPendingFiles([]);
      if (customer && token) {
        const updated = await serviceDeskApi.publicPortal.listRequests(slug, token, includeOrg);
        setRequests(updated);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit request");
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    setSelectedReq(null);
    setEditingReq(false);
    setEditingCommentId(null);
    setConfirmDeleteAttId(null);
    setRequestMessage("");
    if (!requestId || !customer || !token) return;
    let active = true;
    setRequestMessage("Loading request…");
    serviceDeskApi.publicPortal.getRequest(slug, requestId, token).then(detail => {
      if (active) setSelectedReq(detail);
    }).catch(() => {
      if (active) setRequestMessage("Request unavailable. Check your account and the request link.");
    });
    return () => { active = false; };
  }, [slug, requestId, customer, token]);

  const startEditRequest = () => {
    if (!selectedReq) return;
    setEditTitle(selectedReq.title);
    setEditDesc(selectedReq.description ?? "");
    setEditingReq(true);
  };

  const handleSaveRequestEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedReq || !token || !editTitle.trim() || savingReqEdit) return;
    setSavingReqEdit(true);
    try {
      const updated = await serviceDeskApi.publicPortal.updateRequest(
        slug,
        selectedReq.id,
        { title: editTitle.trim(), description: editDesc.trim() || undefined },
        token,
      );
      setSelectedReq({
        ...selectedReq,
        title: updated.title,
        description: updated.description,
        updated_at: updated.updated_at,
      });
      setRequests((prev) =>
        prev.map((r) =>
          r.id === selectedReq.id ? { ...r, title: updated.title, updated_at: updated.updated_at } : r,
        ),
      );
      setEditingReq(false);
      toast("Request updated", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update request", "error");
    } finally {
      setSavingReqEdit(false);
    }
  };

  const handleSaveCommentEdit = async (commentId: string) => {
    if (!selectedReq || !token || !editCommentBody.trim() || savingCommentEdit) return;
    setSavingCommentEdit(true);
    try {
      const updated = await serviceDeskApi.publicPortal.updateComment(
        slug,
        selectedReq.id,
        commentId,
        editCommentBody.trim(),
        token,
      );
      setSelectedReq({
        ...selectedReq,
        comments: selectedReq.comments.map((c) => (c.id === commentId ? updated : c)),
      });
      setEditingCommentId(null);
      setEditCommentBody("");
      toast("Reply updated", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update reply", "error");
    } finally {
      setSavingCommentEdit(false);
    }
  };

  const handleSendReply = async () => {
    if (!selectedReq || !token || !replyBody.trim() || replyBusy) return;
    setReplyBusy(true);
    try {
      const created = await serviceDeskApi.publicPortal.addComment(
        slug,
        selectedReq.id,
        replyBody.trim(),
        token,
      );
      setSelectedReq({
        ...selectedReq,
        comments: [...selectedReq.comments, created],
      });
      setReplyBody("");
    } finally {
      setReplyBusy(false);
    }
  };

  const handleReopen = async () => {
    if (!selectedReq || !token) return;
    await serviceDeskApi.publicPortal.reopenRequest(slug, selectedReq.id, token);
    const refreshed = await serviceDeskApi.publicPortal.getRequest(slug, selectedReq.id, token);
    setSelectedReq(refreshed);
    setRequests((prev) =>
      prev.map((r) =>
        r.id === refreshed.id
          ? { ...r, status_name: refreshed.status_name, status_category: refreshed.status_category, updated_at: refreshed.updated_at }
          : r,
      ),
    );
  };

  const handleConfirmFix = async (confirmed: boolean) => {
    if (!selectedReq || !token) return;
    try {
      const res = await serviceDeskApi.publicPortal.confirmFix(slug, selectedReq.id, { confirmed }, token);
      const refreshed = await serviceDeskApi.publicPortal.getRequest(slug, selectedReq.id, token);
      setSelectedReq(refreshed);
      setRequests((prev) =>
        prev.map((r) =>
          r.id === refreshed.id
            ? { ...r, status_name: refreshed.status_name, status_category: refreshed.status_category, updated_at: refreshed.updated_at }
            : r,
        ),
      );
      toast(
        confirmed
          ? "Thanks for confirming the fix!"
          : res.reopened
            ? "Request reopened and engineering notified."
            : "Feedback recorded for support.",
        "success",
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not record confirmation", "error");
    }
  };

  const handleUploadDetailFiles = async (files: FileList | null) => {
    if (!selectedReq || !token || !files || files.length === 0) return;
    setUploadingDetailFile(true);
    setError(null);
    try {
      const added = [];
      for (const file of Array.from(files)) {
        const att = await serviceDeskApi.publicPortal.uploadAttachment(slug, selectedReq.id, file, { token });
        added.push(att);
      }
      setSelectedReq({
        ...selectedReq,
        attachments: [...selectedReq.attachments, ...added],
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload attachment");
    } finally {
      setUploadingDetailFile(false);
    }
  };

  const handleDeleteDetailAttachment = async (attachmentId: string) => {
    if (!selectedReq || !token || deletingAttId) return;
    setDeletingAttId(attachmentId);
    try {
      await serviceDeskApi.publicPortal.deleteAttachment(slug, selectedReq.id, attachmentId, token);
      setSelectedReq({
        ...selectedReq,
        attachments: selectedReq.attachments.filter((a) => a.id !== attachmentId),
      });
      setConfirmDeleteAttId(null);
      toast("Attachment removed", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to remove attachment", "error");
    } finally {
      setDeletingAttId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6 text-sm text-muted-foreground">
        Loading Help Center…
      </div>
    );
  }

  if (!portal) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background p-6 text-center">
        <LifeBuoy className="h-10 w-10 text-muted-foreground" />
        <h1 className="text-xl font-semibold text-foreground">Help Center unavailable</h1>
        <p className="text-sm text-muted-foreground">{error || "This portal is disabled or does not exist."}</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3">
            <div
              className="grid h-10 w-10 place-items-center rounded-xl text-white shadow-sm"
              style={{ backgroundColor: portal.accent_color || "hsl(var(--primary))" }}
            >
              <LifeBuoy className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-foreground">{portal.title}</h1>
              <p className="text-xs text-muted-foreground">
                <Link to={`/status/${portal.slug}`} className="underline hover:text-foreground">
                  System Statuspage
                </Link>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {customer ? (
              <>
                <div className="text-right text-xs">
                  <div className="font-semibold text-foreground">{customer.name}</div>
                  <div className="text-muted-foreground">
                    {customer.customer_org_name ? `${customer.customer_org_name} · ` : ""}
                    {customer.email}
                  </div>
                </div>
                <Button type="button" size="sm" variant="outline" onClick={() => void handleLogout()}>
                  <LogOut className="mr-1.5 h-3.5 w-3.5" />
                  Sign out
                </Button>
              </>
            ) : (
              <>
                <Button type="button" size="sm" variant="outline" onClick={() => openAuthModal("login")}>
                  <LogIn className="mr-1.5 h-3.5 w-3.5" />
                  Sign in
                </Button>
                {portal.allow_signup && (
                  <Button type="button" size="sm" onClick={() => openAuthModal("register")}>
                    Create account
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-6 py-8">
        {(portal.welcome_message || portal.kb_enabled || portal.virtual_agent_enabled) && (
          <section className="rounded-2xl border border-border bg-card p-6 shadow-sm">
            {portal.welcome_message && <p className="mb-4 text-base font-medium text-foreground">{portal.welcome_message}</p>}
            {(portal.kb_enabled || portal.virtual_agent_enabled) && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                    <input
                      type="text"
                      aria-label="Search knowledge base or ask virtual assistant"
                      value={kbQuery}
                      onChange={(e) => {
                        setKbQuery(e.target.value);
                        setDeflectedNotice(false);
                      }}
                      placeholder="Describe your question to search Knowledge Base articles…"
                      className="w-full rounded-lg border border-border bg-background py-2 pl-9 pr-3 text-sm"
                    />
                  </div>
                  {portal.virtual_agent_enabled && (
                    <Button type="button" onClick={() => void handleAskVirtualAgent()} isLoading={vaBusy}>
                      <Bot className="mr-1.5 h-4 w-4" />
                      Ask Assistant
                    </Button>
                  )}
                </div>

                {vaAnswer && (
                  <div className="rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm">
                    <div className="mb-1 flex items-center gap-1.5 font-semibold text-primary">
                      <Bot className="h-4 w-4" />
                      Virtual Support Assistant
                    </div>
                    <p className="whitespace-pre-wrap text-foreground">{vaAnswer.answer}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void handleMarkDeflected(kbSuggestions[0]?.id)}
                      >
                        <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                        Yes, this solved my issue
                      </Button>
                      <Button type="button" size="sm" disabled={!!savedRequest || submitting} onClick={() => {
                        const question = kbQuery.trim();
                        if (!title.trim()) setTitle(question.slice(0, 255));
                        if ((title.trim() || question.length > 255) && !description.includes(question)) {
                          setDescription([description, question].filter(Boolean).join("\n\n"));
                        }
                        setParams({});
                        window.requestAnimationFrame(() => document.getElementById("portal-req-title")?.focus());
                      }}>
                        Contact support
                      </Button>
                    </div>
                  </div>
                )}

                {kbSuggestions.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Suggested Knowledge Base Articles
                    </div>
                    <div className="grid gap-2 md:grid-cols-2">
                      {kbSuggestions.map((art) => (
                        <div key={art.id} className="rounded-lg border border-border bg-background p-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-1.5 font-medium text-foreground">
                              <FileText className="h-4 w-4 shrink-0 text-primary" />
                              {art.share_token ? (
                                <Link to={`/shared/docs/${art.share_token}`} className="hover:underline">
                                  {art.title}
                                </Link>
                              ) : (
                                art.title
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleMarkDeflected(art.id)}
                              className="shrink-0 text-xs text-primary hover:underline"
                            >
                              Helped!
                            </button>
                          </div>
                          <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{art.excerpt}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {deflectedNotice && (
                  <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                    Glad that helped! We recorded your feedback.
                  </p>
                )}
              </div>
            )}
          </section>
        )}

        {authMode !== "none" && !customer && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="portal-auth-title"
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
          >
            <button
              type="button"
              aria-label="Close sign in dialog"
              disabled={authBusy}
              onClick={() => setAuthMode("none")}
              className="fixed inset-0 bg-black/50 backdrop-blur-sm"
            />
            <div className="relative z-10 w-full max-w-md overflow-hidden rounded-2xl border border-border bg-card shadow-2xl">
              <div className="flex items-start justify-between gap-3 border-b border-border/70 bg-secondary/25 px-6 py-5">
                <div className="flex items-center gap-3">
                  <div
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-white shadow-sm"
                    style={{ backgroundColor: portal.accent_color || "hsl(var(--primary))" }}
                  >
                    <LifeBuoy className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 id="portal-auth-title" className="text-base font-bold text-foreground">
                      {authMode === "register" ? "Create your customer account" : "Sign in to Help Center"}
                    </h2>
                    <p className="text-xs text-muted-foreground">
                      Track your requests, attach files, and reply to support agents.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Close authentication dialog"
                  disabled={authBusy}
                  onClick={() => setAuthMode("none")}
                  className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-4 p-6">
                {portal.allow_signup && (
                  <div className="grid grid-cols-2 rounded-xl border border-border bg-secondary/40 p-1 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => openAuthModal("login")}
                      className={cn(
                        "rounded-lg py-2 transition-all",
                        authMode === "login"
                          ? "bg-card text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      Sign in
                    </button>
                    <button
                      type="button"
                      onClick={() => openAuthModal("register")}
                      className={cn(
                        "rounded-lg py-2 transition-all",
                        authMode === "register"
                          ? "bg-card text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      Create account
                    </button>
                  </div>
                )}

                {authError && (
                  <div
                    role="alert"
                    className="flex items-center gap-2.5 rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
                  >
                    <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="leading-snug">{authError}</span>
                  </div>
                )}

                <form onSubmit={(e) => void handleAuth(e)} className="space-y-3.5">
                  {authMode === "register" && (
                    <div className="space-y-1.5">
                      <label htmlFor="portal-auth-name" className="block text-xs font-medium text-foreground">
                        Full name
                      </label>
                      <div className="relative">
                        <UserIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                        <input
                          id="portal-auth-name"
                          type="text"
                          required
                          autoComplete="name"
                          value={authName}
                          onChange={(e) => setAuthName(e.target.value)}
                          placeholder="Jane Doe"
                          className="w-full rounded-xl border border-border bg-background py-2 pl-9 pr-3 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
                        />
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label htmlFor="portal-auth-email" className="block text-xs font-medium text-foreground">
                      Work or personal email
                    </label>
                    <div className="relative">
                      <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                      <input
                        id="portal-auth-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={authEmail}
                        onChange={(e) => setAuthEmail(e.target.value)}
                        placeholder="you@company.com"
                        className="w-full rounded-xl border border-border bg-background py-2 pl-9 pr-3 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="portal-auth-password" className="block text-xs font-medium text-foreground">
                      Password
                    </label>
                    <div className="relative">
                      <input
                        id="portal-auth-password"
                        type={showPassword ? "text" : "password"}
                        required
                        minLength={8}
                        autoComplete={authMode === "register" ? "new-password" : "current-password"}
                        value={authPassword}
                        onChange={(e) => setAuthPassword(e.target.value)}
                        placeholder={authMode === "register" ? "At least 8 characters" : "Enter your password"}
                        className="w-full rounded-xl border border-border bg-background py-2 pl-3 pr-10 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
                      />
                      <button
                        type="button"
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        onClick={() => setShowPassword((prev) => !prev)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    {authMode === "register" && (
                      <p
                        className={cn(
                          "text-[11px]",
                          authPassword.length >= 8 ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground",
                        )}
                      >
                        {authPassword.length >= 8 ? "✓ Password length looks good" : "Must be at least 8 characters"}
                      </p>
                    )}
                  </div>

                  {authMode === "register" && (
                    <div className="space-y-1.5">
                      <label htmlFor="portal-auth-confirm" className="block text-xs font-medium text-foreground">
                        Confirm password
                      </label>
                      <input
                        id="portal-auth-confirm"
                        type={showPassword ? "text" : "password"}
                        required
                        minLength={8}
                        autoComplete="new-password"
                        value={authConfirmPassword}
                        onChange={(e) => setAuthConfirmPassword(e.target.value)}
                        placeholder="Re-enter your password"
                        className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
                      />
                    </div>
                  )}

                  <div className="pt-1">
                    <Button type="submit" className="w-full" isLoading={authBusy}>
                      {authMode === "register" ? "Create account" : "Sign in"}
                    </Button>
                  </div>
                </form>

                {portal.allow_signup && (
                  <p className="text-center text-xs text-muted-foreground">
                    {authMode === "register" ? (
                      <>
                        Already have an account?{" "}
                        <button
                          type="button"
                          onClick={() => openAuthModal("login")}
                          className="font-semibold text-primary hover:underline"
                        >
                          Sign in
                        </button>
                      </>
                    ) : (
                      <>
                        New to {portal.title}?{" "}
                        <button
                          type="button"
                          onClick={() => openAuthModal("register")}
                          className="font-semibold text-primary hover:underline"
                        >
                          Create an account
                        </button>
                      </>
                    )}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="flex items-center gap-2 border-b border-border pb-2">
          <button
            type="button"
            onClick={() => setParams({})}
            className={cn(
              "rounded-lg px-3 py-1.5 text-sm font-medium",
              activeTab === "submit" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary",
            )}
          >
            Raise a Request
          </button>
          <button
            type="button"
            onClick={() => setParams({ tab: "requests" })}
            className={cn(
              "rounded-lg px-3 py-1.5 text-sm font-medium",
              activeTab === "requests" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary",
            )}
          >
            My Requests {customer ? `(${requests.length})` : ""}
          </button>
        </div>

        {activeTab === "submit" && (
          <div className="grid gap-6 md:grid-cols-3">
            <aside className="space-y-4">
              {groupedTypes.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border p-4 text-xs text-muted-foreground">
                  General support request
                </p>
              ) : (
                groupedTypes.map(([cat, list]) => (
                  <div key={cat} className="space-y-1.5">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{cat}</h2>
                    {list.map((rt) => (
                      <button
                        type="button"
                        key={rt.id}
                        onClick={() => {
                          setSelectedType(rt);
                          setAnswers({});
                        }}
                        className={cn(
                          "w-full rounded-xl border p-3 text-left transition-colors",
                          selectedType?.id === rt.id
                            ? "border-primary bg-primary/10"
                            : "border-border bg-card hover:bg-secondary/50",
                        )}
                      >
                        <div className="text-sm font-semibold text-foreground">{rt.name}</div>
                        {rt.description && <p className="mt-0.5 text-xs text-muted-foreground">{rt.description}</p>}
                      </button>
                    ))}
                  </div>
                ))
              )}
            </aside>

            <form
              onSubmit={(e) => void handleSubmitRequest(e)}
              onPaste={handlePasteFiles}
              className="space-y-4 rounded-2xl border border-border bg-card p-6 md:col-span-2"
            >
              <h2 className="text-base font-semibold">
                {selectedType ? selectedType.name : "Submit a Support Request"}
              </h2>
              {submitSuccess && (
                <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-300">
                  <span>{submitSuccess}</span>
                  {receiptId && !savedRequest && <Link className="ml-2 underline" to={`?request=${receiptId}`}>Track request</Link>}
                </div>
              )}
              {error && (
                <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                  {error}
                </div>
              )}
              <fieldset disabled={!!savedRequest || submitting} className="space-y-4">
              {!customer && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="portal-anon-name" className="mb-1 block text-xs font-medium text-muted-foreground">
                      Your name
                    </label>
                    <input
                      id="portal-anon-name"
                      type="text"
                      value={anonName}
                      onChange={(e) => setAnonName(e.target.value)}
                      placeholder="Jane Doe"
                      className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="portal-anon-email" className="mb-1 block text-xs font-medium text-muted-foreground">
                      Your email
                    </label>
                    <input
                      id="portal-anon-email"
                      type="email"
                      value={anonEmail}
                      onChange={(e) => setAnonEmail(e.target.value)}
                      placeholder="jane@acme.com"
                      className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                    />
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="portal-req-title" className="mb-1 block text-xs font-medium text-muted-foreground">
                  Summary *
                </label>
                <input
                  id="portal-req-title"
                  maxLength={255}
                  type="text"
                  required
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    if (portal.kb_enabled && e.target.value.length >= 4) {
                      setKbQuery(e.target.value);
                    }
                  }}
                  placeholder="Briefly summarize what you need help with"
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label htmlFor="portal-req-desc" className="mb-1 block text-xs font-medium text-muted-foreground">
                  Description
                </label>
                <textarea
                  id="portal-req-desc"
                  rows={4}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Include any helpful details, steps, or error messages…"
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                />
              </div>

              {visibleFields.map((field) => (
                <div key={field.key}>
                  <label htmlFor={`dyn-${field.key}`} className="mb-1 block text-xs font-medium text-muted-foreground">
                    {field.label} {field.required ? "*" : ""}
                  </label>
                  {field.type === "select" ? (
                    <SelectBox
                      id={`dyn-${field.key}`}
                      fullWidth
                      required={field.required}
                      value={String(answers[field.key] ?? "")}
                      onChange={(e) => setAnswers((prev) => ({ ...prev, [field.key]: e.target.value }))}
                    >
                      <option value="">Select…</option>
                      {(field.options ?? []).map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </SelectBox>
                  ) : field.type === "checkbox" ? (
                    <label className="inline-flex items-center gap-2 text-sm">
                      <input
                        id={`dyn-${field.key}`}
                        type="checkbox"
                        checked={Boolean(answers[field.key])}
                        onChange={(e) => setAnswers((prev) => ({ ...prev, [field.key]: e.target.checked }))}
                      />
                      {field.placeholder || field.label}
                    </label>
                  ) : field.type === "textarea" ? (
                    <textarea
                      id={`dyn-${field.key}`}
                      rows={3}
                      required={field.required}
                      value={String(answers[field.key] ?? "")}
                      onChange={(e) => setAnswers((prev) => ({ ...prev, [field.key]: e.target.value }))}
                      placeholder={field.placeholder}
                      className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                    />
                  ) : field.type === "date" ? (
                    <DateField
                      id={`dyn-${field.key}`}
                      label={field.label}
                      hideLabel
                      required={field.required}
                      placeholder={field.placeholder}
                      value={String(answers[field.key] ?? "")}
                      onChange={(nextDate) => setAnswers((prev) => ({ ...prev, [field.key]: nextDate }))}
                    />
                  ) : (
                    <input
                      id={`dyn-${field.key}`}
                      type={field.type === "number" ? "number" : field.type === "url" ? "url" : "text"}
                      required={field.required}
                      value={String(answers[field.key] ?? "")}
                      onChange={(e) => setAnswers((prev) => ({ ...prev, [field.key]: e.target.value }))}
                      placeholder={field.placeholder}
                      className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                    />
                  )}
                </div>
              ))}

              </fieldset>
              <div className="space-y-2">
                <label htmlFor="portal-attachments" className="block text-xs font-medium text-muted-foreground">
                  Attachments (PDF, screenshots, videos, logs — up to 100 MiB each; you can also Ctrl+V screenshots)
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <label
                    htmlFor="portal-attachments"
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-border bg-background px-3 py-2 text-xs font-medium text-foreground hover:bg-secondary/50"
                  >
                    <Paperclip className="h-3.5 w-3.5 text-primary" />
                    Attach files (PDF, images, videos…)
                  </label>
                  <input
                    id="portal-attachments"
                    disabled={submitting}
                    type="file"
                    multiple
                    accept="image/*,video/*,.pdf,.txt,.log,.md,.csv,.json,.zip,.doc,.docx,.xls,.xlsx"
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files) addPendingFiles(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </div>
                {pendingFiles.length > 0 && (
                  <ul className="space-y-1.5">
                    {pendingFiles.map((file) => {
                      const fileKey = `${file.name}-${file.size}-${file.lastModified}`;
                      return (
                      <li
                        key={fileKey}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-1.5 text-xs"
                      >
                        <span className="flex min-w-0 items-center gap-1.5 truncate">
                          {file.type.startsWith("image/") ? (
                            <ImageIcon className="h-3.5 w-3.5 shrink-0 text-primary" />
                          ) : file.type.startsWith("video/") ? (
                            <Film className="h-3.5 w-3.5 shrink-0 text-primary" />
                          ) : (
                            <FileText className="h-3.5 w-3.5 shrink-0 text-primary" />
                          )}
                          <span className="truncate font-medium text-foreground">{file.name}</span>
                          <span className="shrink-0 text-muted-foreground">({formatFileSize(file.size)})</span>
                        </span>
                        <button
                          type="button"
                          disabled={submitting}
                          aria-label={`Remove ${file.name}`}
                          onClick={() =>
                            setPendingFiles((prev) =>
                              prev.filter((f) => `${f.name}-${f.size}-${f.lastModified}` !== fileKey),
                            )
                          }
                          className="rounded p-0.5 text-muted-foreground hover:text-destructive"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div className="flex justify-end">
                <Button type="submit" isLoading={submitting}>
                  <Send className="mr-1.5 h-4 w-4" />
                  {savedRequest ? (pendingFiles.length ? "Retry attachments" : "Finish") : "Submit Request"}
                </Button>
              </div>
            </form>
          </div>
        )}

        {activeTab === "requests" && (
          !customer ? (
            <div className="mx-auto max-w-md rounded-2xl border border-dashed border-border bg-card/60 p-8 text-center">
              <LifeBuoy className="mx-auto mb-3 h-8 w-8 text-primary" />
              <h2 className="text-base font-semibold text-foreground">Sign in to view your requests</h2>
              <p className="mt-1 mb-5 text-sm text-muted-foreground">
                Track ticket status, attach screenshots or videos, and reply directly to our support team.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button type="button" size="sm" onClick={() => openAuthModal("login")}>
                  <LogIn className="mr-1.5 h-3.5 w-3.5" />
                  Sign in
                </Button>
                {portal.allow_signup && (
                  <Button type="button" size="sm" variant="outline" onClick={() => openAuthModal("register")}>
                    Create account
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <div className="grid gap-6 md:grid-cols-5">
              <div className="space-y-3 md:col-span-2">
                {customer.customer_org_name && (
                  <label className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs">
                    <input
                      type="checkbox"
                      checked={includeOrg}
                      onChange={(e) => setIncludeOrg(e.target.checked)}
                    />
                    <Building2 className="h-3.5 w-3.5 text-primary" />
                    Show all requests for {customer.customer_org_name}
                  </label>
                )}
                {requests.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                    No requests found yet.
                  </p>
                ) : (
                  requests.map((r) => (
                    <button
                      type="button"
                      key={r.id}
                      onClick={() => setParams({ request: r.id })}
                      className={cn(
                        "w-full rounded-xl border p-3.5 text-left transition-colors",
                        selectedReq?.id === r.id ? "border-primary bg-primary/5" : "border-border bg-card hover:bg-secondary/40",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span className="font-mono font-semibold text-foreground">{r.identifier}</span>
                        <span className="rounded-full bg-secondary px-2 py-0.5 font-medium text-foreground">
                          {r.status_name}
                        </span>
                      </div>
                      <div className="mt-1 font-medium text-foreground">{r.title}</div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        Updated {formatRelativeTime(r.updated_at)}
                      </div>
                    </button>
                  ))
                )}
              </div>

              <div className="rounded-2xl border border-border bg-card p-5 md:col-span-3">
                {!selectedReq ? (
                  <div className="flex h-48 items-center justify-center text-sm text-muted-foreground">
                    {requestMessage || "Select a request to view updates and reply."}
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border pb-3">
                      <div className="min-w-0 flex-1">
                        <span className="font-mono text-xs text-muted-foreground">{selectedReq.identifier}</span>
                        {!editingReq && <h3 className="text-lg font-semibold text-foreground">{selectedReq.title}</h3>}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">
                          {selectedReq.status_name}
                        </span>
                        {selectedReq.can_edit && !editingReq && (
                          <Button type="button" size="sm" variant="outline" onClick={startEditRequest}>
                            <Pencil className="mr-1 h-3.5 w-3.5" />
                            Edit
                          </Button>
                        )}
                        {selectedReq.status_category === "Done" && (
                          <Button type="button" size="sm" variant="outline" onClick={() => void handleReopen()}>
                            <RotateCcw className="mr-1 h-3.5 w-3.5" />
                            Reopen
                          </Button>
                        )}
                      </div>
                    </div>

                    {selectedReq.installation_updates?.map((update) => (
                      <div
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm"
                        key={JSON.stringify([update.product, update.line])}
                      >
                        <p>
                          <strong>
                            {update.product} {update.line}
                          </strong>{" "}
                          · Production · {update.status} · {new Date(update.observed_at).toLocaleDateString()}
                        </p>
                        {update.status === "verified fixed" && (
                          <div className="flex items-center gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => void handleConfirmFix(true)}
                            >
                              Confirm fix
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => void handleConfirmFix(false)}
                            >
                              Still broken
                            </Button>
                          </div>
                        )}
                      </div>
                    ))}
                    {selectedReq.delivery_confirmations && selectedReq.delivery_confirmations.length > 0 && (
                      <div className="space-y-1 rounded-lg border border-border bg-secondary/20 p-2.5 text-xs">
                        {selectedReq.delivery_confirmations.slice(0, 3).map((conf) => (
                          <p key={conf.id}>
                            <span className="font-semibold capitalize">{conf.status}</span> · {conf.label}
                            {conf.actor ? ` (${conf.actor})` : ""} · {formatRelativeTime(conf.occurred_at)}
                          </p>
                        ))}
                      </div>
                    )}
                    {!selectedReq.can_edit && selectedReq.edit_lock_reason && (
                      <div className="flex items-center gap-2 rounded-lg border border-border bg-secondary/40 px-3 py-2 text-xs text-muted-foreground">
                        <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{selectedReq.edit_lock_reason}</span>
                      </div>
                    )}

                    {selectedReq.csat_token && (
                      <div className="flex items-center justify-between rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
                        <span className="font-medium text-amber-800 dark:text-amber-200">
                          How was our support on this request?
                        </span>
                        <Link
                          to={`/csat/${selectedReq.csat_token}`}
                          className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                        >
                          <Star className="h-3.5 w-3.5" />
                          Rate experience
                        </Link>
                      </div>
                    )}

                    {editingReq ? (
                      <form onSubmit={(e) => void handleSaveRequestEdit(e)} className="space-y-3 rounded-xl border border-border bg-secondary/20 p-4">
                        <div className="space-y-1">
                          <label htmlFor="portal-edit-title" className="block text-xs font-medium text-foreground">
                            Summary *
                          </label>
                          <input
                            id="portal-edit-title"
                            type="text"
                            required
                            maxLength={255}
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="portal-edit-desc" className="block text-xs font-medium text-foreground">
                            Description
                          </label>
                          <textarea
                            id="portal-edit-desc"
                            rows={4}
                            value={editDesc}
                            onChange={(e) => setEditDesc(e.target.value)}
                            placeholder="Add or update request details…"
                            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                          />
                        </div>
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={savingReqEdit}
                            onClick={() => setEditingReq(false)}
                          >
                            Cancel
                          </Button>
                          <Button type="submit" size="sm" isLoading={savingReqEdit} disabled={!editTitle.trim()}>
                            Save changes
                          </Button>
                        </div>
                      </form>
                    ) : (
                      selectedReq.description && (
                        <Markdown text={selectedReq.description} className="text-sm text-foreground" />
                      )
                    )}

                    <div className="space-y-2 border-t border-border pt-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          <Paperclip className="h-3.5 w-3.5" />
                          Attachments ({selectedReq.attachments.length})
                        </div>
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-secondary">
                          <Paperclip className="h-3 w-3 text-primary" />
                          {uploadingDetailFile ? "Uploading…" : "Add file"}
                          <input
                            type="file"
                            multiple
                            disabled={uploadingDetailFile}
                            accept="image/*,video/*,.pdf,.txt,.log,.md,.csv,.json,.zip,.doc,.docx,.xls,.xlsx"
                            className="hidden"
                            onChange={(e) => {
                              void handleUploadDetailFiles(e.target.files);
                              e.target.value = "";
                            }}
                          />
                        </label>
                      </div>
                      {selectedReq.attachments.length > 0 && (
                        <div className="space-y-2">
                          {selectedReq.attachments.map((att) => {
                            const ct = att.content_type ?? "";
                            const inlineUrl = serviceDeskApi.publicPortal.attachmentUrl(slug, selectedReq.id, att.id, token, true);
                            const downloadUrl = serviceDeskApi.publicPortal.attachmentUrl(slug, selectedReq.id, att.id, token, false);
                            return (
                              <div key={att.id} className="space-y-2 rounded-lg border border-border bg-background p-2.5 text-xs">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="flex min-w-0 items-center gap-1.5 truncate font-medium text-foreground">
                                    {ct.startsWith("image/") ? (
                                      <ImageIcon className="h-3.5 w-3.5 shrink-0 text-primary" />
                                    ) : ct.startsWith("video/") ? (
                                      <Film className="h-3.5 w-3.5 shrink-0 text-primary" />
                                    ) : (
                                      <FileText className="h-3.5 w-3.5 shrink-0 text-primary" />
                                    )}
                                    <span className="truncate">{att.filename}</span>
                                    <span className="shrink-0 text-muted-foreground">({formatFileSize(att.size)})</span>
                                  </span>
                                  <div className="flex shrink-0 items-center gap-2">
                                    <a
                                      href={downloadUrl}
                                      download={att.filename}
                                      className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                                    >
                                      <Download className="h-3.5 w-3.5" />
                                      Download
                                    </a>
                                    {selectedReq.can_edit &&
                                      (confirmDeleteAttId === att.id ? (
                                        <span className="inline-flex items-center gap-1">
                                          <button
                                            type="button"
                                            disabled={deletingAttId === att.id}
                                            onClick={() => void handleDeleteDetailAttachment(att.id)}
                                            className="rounded bg-destructive px-2 py-0.5 text-[11px] font-semibold text-destructive-foreground hover:opacity-90 disabled:opacity-50"
                                          >
                                            {deletingAttId === att.id ? "Removing…" : "Confirm"}
                                          </button>
                                          <button
                                            type="button"
                                            disabled={deletingAttId === att.id}
                                            onClick={() => setConfirmDeleteAttId(null)}
                                            className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
                                          >
                                            Cancel
                                          </button>
                                        </span>
                                      ) : (
                                        <button
                                          type="button"
                                          aria-label={`Remove ${att.filename}`}
                                          onClick={() => setConfirmDeleteAttId(att.id)}
                                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                          Remove
                                        </button>
                                      ))}
                                  </div>
                                </div>
                                {ct.startsWith("image/") && !ct.includes("svg") && (
                                  <img
                                    src={inlineUrl}
                                    alt={att.filename}
                                    className="max-h-56 rounded-md border border-border object-contain"
                                  />
                                )}
                                {ct.startsWith("video/") && (
                                  <video
                                    src={inlineUrl}
                                    controls
                                    className="max-h-64 w-full rounded-md border border-border bg-black"
                                  >
                                    <track kind="captions" />
                                  </video>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="space-y-2.5 border-t border-border pt-3">
                      <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        <MessageSquare className="h-3.5 w-3.5" />
                        Conversation ({selectedReq.comments.length})
                      </div>
                      {selectedReq.comments.map((c) => (
                        <div
                          key={c.id}
                          className={cn(
                            "rounded-lg border p-3 text-sm",
                            c.is_customer ? "border-primary/30 bg-primary/5" : "border-border bg-secondary/20",
                          )}
                        >
                          <div className="mb-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span className="font-semibold text-foreground">
                              {c.author_name} {c.is_customer ? "(You)" : "(Support)"}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <span>{formatRelativeTime(c.created_at)}</span>
                              {c.can_edit && editingCommentId !== c.id && (
                                <button
                                  type="button"
                                  aria-label="Edit reply"
                                  onClick={() => {
                                    setEditingCommentId(c.id);
                                    setEditCommentBody(c.body);
                                  }}
                                  className="rounded p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                                >
                                  <Pencil className="h-3 w-3" aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          </div>
                          {editingCommentId === c.id ? (
                            <div className="space-y-2 pt-1">
                              <textarea
                                rows={2}
                                aria-label="Edit reply body"
                                value={editCommentBody}
                                onChange={(e) => setEditCommentBody(e.target.value)}
                                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                              />
                              <div className="flex justify-end gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={savingCommentEdit}
                                  onClick={() => {
                                    setEditingCommentId(null);
                                    setEditCommentBody("");
                                  }}
                                >
                                  Cancel
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  isLoading={savingCommentEdit}
                                  disabled={!editCommentBody.trim()}
                                  onClick={() => void handleSaveCommentEdit(c.id)}
                                >
                                  Save
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <Markdown text={c.body} className="text-sm text-foreground" />
                          )}
                        </div>
                      ))}

                      <div className="flex gap-2 pt-2">
                        <textarea
                          rows={2}
                          aria-label="Reply to support"
                          value={replyBody}
                          onChange={(e) => setReplyBody(e.target.value)}
                          placeholder="Write a reply…"
                          className="flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm"
                        />
                        <Button type="button" onClick={() => void handleSendReply()} isLoading={replyBusy}>
                          Send
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )
        )}
      </main>
    </div>
  );
}
