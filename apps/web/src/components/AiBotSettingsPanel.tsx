import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, CheckCircle2, KeyRound, Sparkles, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import type { AiBotProvider } from "../types";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { ProjectSpinner } from "./ui/ProjectSpinner";
import { SelectBox } from "./ui/SelectBox";
import { Textarea } from "./ui/Textarea";
import { useToast } from "./ui/Toast";

const PROVIDER_PRESETS: Record<
  AiBotProvider,
  { label: string; baseUrl: string; defaultModel: string; defaultName: string; defaultHandle: string }
> = {
  openai: {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    defaultName: "Kanbrix AI",
    defaultHandle: "bot",
  },
  grok: {
    label: "Grok (xAI)",
    baseUrl: "https://api.x.ai/v1",
    defaultModel: "grok-3-mini",
    defaultName: "Grok Bot",
    defaultHandle: "grok",
  },
  openrouter: {
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o-mini",
    defaultName: "OpenBot",
    defaultHandle: "bot",
  },
  custom: {
    label: "Custom (OpenAI-compatible)",
    baseUrl: "http://localhost:11434/v1",
    defaultModel: "llama3.1",
    defaultName: "Custom Bot",
    defaultHandle: "bot",
  },
};

export function AiBotSettingsPanel({ workspaceId }: { workspaceId: string }) {
  const client = useQueryClient();
  const { toast } = useToast();

  const settingsQuery = useQuery({
    queryKey: ["workspace-ai-bot", workspaceId],
    queryFn: () => api.aiBot.get(workspaceId),
    enabled: Boolean(workspaceId && api.aiBot?.get),
  });

  const [enabled, setEnabled] = useState(false);
  const [provider, setProvider] = useState<AiBotProvider>("openai");
  const [botName, setBotName] = useState("Kanbrix AI");
  const [botHandle, setBotHandle] = useState("bot");
  const [apiBaseUrl, setApiBaseUrl] = useState("https://api.openai.com/v1");
  const [model, setModel] = useState("gpt-4o-mini");
  const [apiKey, setApiKey] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [systemPrompt, setSystemPrompt] = useState("");
  const [autoReplyMentions, setAutoReplyMentions] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testReply, setTestReply] = useState<string | null>(null);

  useEffect(() => {
    const data = settingsQuery.data;
    if (!data) return;
    setEnabled(data.enabled);
    setProvider(data.provider);
    setBotName(data.bot_name);
    setBotHandle(data.bot_handle);
    setApiBaseUrl(data.api_base_url);
    setModel(data.model);
    setApiKey("");
    setClearKey(false);
    setSystemPrompt(data.system_prompt ?? "");
    setAutoReplyMentions(data.auto_reply_mentions);
  }, [settingsQuery.data]);

  const handleProviderChange = (next: AiBotProvider) => {
    setProvider(next);
    const preset = PROVIDER_PRESETS[next];
    setApiBaseUrl(preset.baseUrl);
    setModel(preset.defaultModel);
    if (!settingsQuery.data?.has_api_key) {
      setBotName(preset.defaultName);
      setBotHandle(preset.defaultHandle);
    }
  };

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setTestReply(null);
    try {
      const saved = await api.aiBot.save(workspaceId, {
        enabled,
        provider,
        bot_name: botName.trim() || "Kanbrix AI",
        bot_handle: botHandle.trim().replace(/^@+/, "") || "bot",
        api_base_url: apiBaseUrl.trim(),
        model: model.trim(),
        api_key: apiKey.trim() || undefined,
        clear_api_key: clearKey || undefined,
        system_prompt: systemPrompt.trim() || undefined,
        auto_reply_mentions: autoReplyMentions,
      });
      setApiKey("");
      setClearKey(false);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["workspace-ai-bot", workspaceId] }),
        client.invalidateQueries({ queryKey: ["workspace-ai-bot-status", workspaceId] }),
      ]);
      toast(
        saved.enabled ? `${saved.bot_name} settings saved` : "AI Bot settings saved",
        "success",
      );
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not save AI Bot settings", "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleTest() {
    if (testing) return;
    setTesting(true);
    setTestReply(null);
    try {
      const res = await api.aiBot.test(workspaceId);
      setTestReply(res.reply);
      toast(`Connected to ${res.model}`, "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "AI Bot test failed", "error");
    } finally {
      setTesting(false);
    }
  }

  if (settingsQuery.isPending) {
    return <ProjectSpinner size="sm" message="Loading AI Bot settings…" />;
  }

  const hasSavedKey = Boolean(settingsQuery.data?.has_api_key) && !clearKey;

  return (
    <section
      aria-labelledby="ai-bot-settings-heading"
      className="rounded-xl border border-border bg-card p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/75 pb-4">
        <div className="space-y-1">
          <h3 id="ai-bot-settings-heading" className="flex items-center gap-2 text-base font-semibold text-foreground">
            <Bot className="h-4 w-4 text-primary" aria-hidden="true" />
            Built-in AI Bot (OpenAI, Grok, OpenRouter &amp; Custom)
          </h3>
          <p className="text-xs text-muted-foreground">
            Connect an LLM provider so teammates can summarize or triage tickets, ask questions inside any ticket, or mention{" "}
            <code className="rounded bg-secondary px-1 py-0.5 text-[11px] text-foreground">
              @{botHandle.replace(/^@+/, "") || "bot"}
            </code>{" "}
            in comments for an automatic reply.
          </p>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          <span>{enabled ? "Enabled" : "Disabled"}</span>
        </label>
      </div>

      <form onSubmit={(e) => void handleSave(e)} className="mt-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="ai-bot-provider" className="block text-xs font-medium text-foreground">
              Provider
            </label>
            <SelectBox
              id="ai-bot-provider"
              fullWidth
              value={provider}
              onChange={(e) => handleProviderChange(e.target.value as AiBotProvider)}
            >
              {(Object.keys(PROVIDER_PRESETS) as AiBotProvider[]).map((key) => (
                <option key={key} value={key}>
                  {PROVIDER_PRESETS[key].label}
                </option>
              ))}
            </SelectBox>
          </div>
          <Input
            label="Model"
            placeholder="e.g. gpt-4o-mini, grok-3-mini"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            required
            maxLength={120}
          />
          <Input
            label="Bot display name"
            placeholder="Kanbrix AI"
            value={botName}
            onChange={(e) => setBotName(e.target.value)}
            required
            maxLength={80}
          />
          <Input
            label="Comment mention handle"
            placeholder="bot"
            value={botHandle}
            onChange={(e) => setBotHandle(e.target.value.replace(/^@+/, ""))}
            required
            maxLength={40}
          />
          <Input
            label="API Base URL"
            placeholder="https://api.openai.com/v1"
            value={apiBaseUrl}
            onChange={(e) => setApiBaseUrl(e.target.value)}
            required
          />
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="ai-bot-api-key" className="block text-xs font-medium text-foreground">
                API Key
              </label>
              {hasSavedKey && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                  <KeyRound className="h-3 w-3" aria-hidden="true" />
                  Key saved
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <input
                id="ai-bot-api-key"
                type="password"
                autoComplete="new-password"
                placeholder={hasSavedKey ? "•••••••••••••••• (leave blank to keep)" : "sk-... or xai-..."}
                value={apiKey}
                onChange={(e) => {
                  setApiKey(e.target.value);
                  if (e.target.value) setClearKey(false);
                }}
                className="w-full min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm text-foreground"
              />
              {hasSavedKey && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setClearKey(true);
                    setApiKey("");
                  }}
                  title="Remove saved API key"
                  aria-label="Remove saved API key"
                  className="shrink-0 text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              )}
            </div>
          </div>
        </div>

        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/70 bg-secondary/20 px-3 py-2 text-xs font-medium text-foreground">
          <input
            type="checkbox"
            checked={autoReplyMentions}
            onChange={(e) => setAutoReplyMentions(e.target.checked)}
          />
          <span>
            Auto-reply when a teammate mentions{" "}
            <code className="rounded bg-card px-1 py-0.5 font-mono text-[11px]">
              @{botHandle.replace(/^@+/, "") || "bot"}
            </code>{" "}
            in a ticket comment
          </span>
        </label>

        <Textarea
          label="Custom system prompt (optional)"
          placeholder="Optional instructions for how the bot should respond to your team's tickets…"
          value={systemPrompt}
          onChange={(e) => setSystemPrompt(e.target.value)}
          rows={3}
        />

        {testReply && (
          <div className="flex items-start gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2.5 text-xs text-foreground">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-semibold text-emerald-700 dark:text-emerald-300">Connection verified</p>
              <p className="mt-0.5 text-muted-foreground">{testReply}</p>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/70 pt-3">
          <Button
            type="button"
            size="sm"
            variant="outline"
            isLoading={testing}
            disabled={saving || !hasSavedKey}
            onClick={() => void handleTest()}
            className="gap-1.5"
            title={!hasSavedKey ? "Save an API key first to test the connection" : undefined}
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Test connection
          </Button>
          <Button type="submit" size="sm" isLoading={saving} className="gap-1.5">
            Save AI Bot settings
          </Button>
        </div>
      </form>
    </section>
  );
}
