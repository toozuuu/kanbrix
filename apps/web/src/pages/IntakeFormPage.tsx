import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { CheckCircle2, ClipboardList } from "lucide-react";
import { api } from "../lib/api";
import type { PublicIntakeForm } from "../types";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { SelectBox } from "../components/ui/SelectBox";
import { Textarea } from "../components/ui/Textarea";
import { ProjectSpinner } from "../components/ui/ProjectSpinner";

export function IntakeFormPage() {
  const { slug } = useParams<{ slug: string }>();
  const [form, setForm] = useState<PublicIntakeForm | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [type, setType] = useState("Task");
  const [priority, setPriority] = useState("Medium");
  const [reporterName, setReporterName] = useState("");
  const [reporterEmail, setReporterEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [createdKey, setCreatedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!slug) {
      setLoadError("Invalid intake form link.");
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setLoadError("");
    api.forms
      .getPublic(slug)
      .then((data) => {
        if (!active) return;
        setForm(data);
        setType(data.default_type || "Task");
        setPriority(data.default_priority || "Medium");
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : "This intake form could not be found.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!slug || !title.trim() || submitting) return;
    setSubmitting(true);
    setSubmitError("");
    try {
      const res = await api.forms.submitPublic(slug, {
        title: title.trim(),
        description: description.trim() || undefined,
        type,
        priority,
        reporter_name: reporterName.trim() || undefined,
        reporter_email: reporterEmail.trim() || undefined,
      });
      setCreatedKey(res.identifier);
      setTitle("");
      setDescription("");
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Could not submit your request.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-background px-4 py-10 sm:py-16">
      <div className="mx-auto max-w-xl">
        {loading ? (
          <ProjectSpinner message="Loading intake form…" />
        ) : loadError || !form ? (
          <div className="rounded-2xl border border-border bg-card p-8 text-center shadow-sm">
            <ClipboardList className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
            <h1 className="mt-3 text-lg font-semibold text-foreground">Form unavailable</h1>
            <p className="mt-1 text-sm text-muted-foreground">{loadError || "This form is no longer active."}</p>
          </div>
        ) : createdKey ? (
          <div className="rounded-2xl border border-border bg-card p-8 text-center shadow-sm space-y-4">
            <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" aria-hidden="true" />
            <div className="space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {form.project_name} ({form.project_key})
              </p>
              <h1 className="text-2xl font-semibold text-foreground">Request submitted</h1>
              <p className="text-sm text-muted-foreground">
                Your ticket has been created and tracked under:
              </p>
            </div>
            <div className="inline-flex items-center rounded-xl border border-primary/30 bg-primary/10 px-4 py-2 font-mono text-lg font-bold text-primary">
              {createdKey}
            </div>
            <div className="pt-2">
              <Button type="button" variant="outline" onClick={() => setCreatedKey(null)}>
                Submit another request
              </Button>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-border bg-card p-6 sm:p-8 shadow-sm space-y-6">
            <header className="space-y-1.5 border-b border-border/75 pb-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-primary">
                {form.project_name} · {form.project_key}
              </p>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">{form.title}</h1>
              {form.description && (
                <p className="text-sm text-muted-foreground">{form.description}</p>
              )}
            </header>

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              <Input
                label="Summary"
                placeholder="Brief title for your request or issue"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                maxLength={255}
              />

              <Textarea
                label="Details (optional)"
                placeholder="Describe the context, steps to reproduce, or expected outcome…"
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1.5 text-xs font-semibold text-foreground">
                  <span>Type</span>
                  <SelectBox
                    fullWidth
                    aria-label="Issue type"
                    value={type}
                    onChange={(e) => setType(e.target.value)}
                  >
                    {["Task", "Bug", "Story", "Epic"].map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </SelectBox>
                </label>

                <label className="block space-y-1.5 text-xs font-semibold text-foreground">
                  <span>Priority</span>
                  <SelectBox
                    fullWidth
                    aria-label="Priority"
                    value={priority}
                    onChange={(e) => setPriority(e.target.value)}
                  >
                    {["Lowest", "Low", "Medium", "High", "Urgent"].map((p) => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </SelectBox>
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="Your name (optional)"
                  placeholder="Jane Doe"
                  value={reporterName}
                  onChange={(e) => setReporterName(e.target.value)}
                  maxLength={120}
                />
                <Input
                  label="Your email (optional)"
                  type="email"
                  placeholder="jane@example.com"
                  value={reporterEmail}
                  onChange={(e) => setReporterEmail(e.target.value)}
                  maxLength={160}
                />
              </div>

              {submitError && (
                <p role="alert" className="text-sm text-destructive">{submitError}</p>
              )}

              <div className="flex justify-end pt-2">
                <Button type="submit" isLoading={submitting} disabled={!title.trim() || submitting}>
                  Submit request
                </Button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
