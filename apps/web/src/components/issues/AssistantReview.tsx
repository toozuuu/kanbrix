import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../lib/api";
import { request } from "../../lib/api/client";
import { Button } from "../ui/Button";
import { SelectBox } from "../ui/SelectBox";
import { IssueToolPanel } from "./IssueTools";

const roles = {
  developer: "Developer",
  qa: "QA",
  support: "Support",
  pm: "Product manager",
  docs: "Documentation",
  devops: "DevOps",
};
type Role = keyof typeof roles;
type Proposal = {
  id: string;
  author_id: string;
  specialist: Role;
  content: string;
  revision: number;
  state: string;
  stale: boolean;
  citation_warnings?: string[];
  applied_target_type?: string | null;
};
export function AssistantReview({
  workspace,
  issue,
  version,
  user,
  admin,
  ready,
}: {
  workspace: string;
  issue: string;
  version: string;
  user?: string;
  admin: boolean;
  ready: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<Role>("developer");
  const [body, setBody] = useState("");
  const [editing, setEditing] = useState<Proposal | null>(null);
  const [evidence, setEvidence] = useState(version);
  const url = `/issues/${issue}/proposals`;
  const client = useQueryClient();
  const proposals = useQuery({ queryKey: [url], enabled: open, queryFn: () => request<Proposal[]>(url) });
  const save = useMutation({
    mutationFn: async ({ item, action, applyMode }: { item?: Proposal; action: string; applyMode?: string }) => {
      return request(item ? `${url}/${item.id}` : url, {
        method: "POST",
        body: JSON.stringify(
          item
            ? {
                revision: item.revision,
                action,
                content: action === "edit" ? body : undefined,
                ...(applyMode ? { apply_mode: applyMode } : {}),
              }
            : { content: body, specialist: role, issue_version: evidence },
        ),
      });
    },
    onSuccess: async (_, v) => {
      if (["edit", "create"].includes(v.action)) {
        setBody("");
        setEditing(null);
        setEvidence(version);
      }
      await client.invalidateQueries({ queryKey: [url] });
      if (v.action === "apply") {
        await client.invalidateQueries({ queryKey: ["comments", issue] });
        await client.invalidateQueries({ queryKey: [`/issues/${issue}/cases`] });
      }
    },
  });
  const generate = useMutation({
    mutationFn: () => api.aiBot.assistIssue(workspace, issue, { action: role, post_comment: false }),
    onSuccess: (result) => {
      setBody(result.content);
      setEvidence(result.sources?.version ?? version);
    },
  });
  const sources = generate.data?.sources;
  return (
    <IssueToolPanel title="Assistant review" onToggle={setOpen}>
      {open && (
        <div className="text-xs space-y-3">
          <p>
            Evidence comes from this ticket and its public discussion. Check assumptions before approval. Apply adds one
            internal note.
          </p>
          <SelectBox
            aria-label="Specialist"
            value={role}
            disabled={!!editing || generate.isPending}
            onChange={(e) => {
              setRole(e.target.value as Role);
              generate.reset();
              setBody("");
              setEvidence(version);
            }}
          >
            {Object.entries(roles).map(([k, name]) => (
              <option key={k} value={k}>
                {name}
              </option>
            ))}
          </SelectBox>
          {!editing && (
            <Button
              size="sm"
              type="button"
              disabled={!ready || !!body || generate.isPending}
              onClick={() => generate.mutate()}
            >
              {ready ? "Generate draft" : "AI unavailable · draft manually"}
            </Button>
          )}
          {sources && !editing && body && (
            <aside className="rounded border border-border p-2 space-y-1">
              <strong>Draft sources · {sources.ticket}</strong>
              <p>Ticket updated {new Date(sources.version).toLocaleString()}</p>
              {!sources.description && <p>No description supplied.</p>}
              {!sources.comments.length && <p>No public discussion available.</p>}
              {sources.comments.map((id, index) => (
                <p key={id}>
                  [C{index + 1}] Public comment · {id}
                </p>
              ))}
              <p>Verify any references before approval. Repository files and deployment logs were not supplied.</p>
            </aside>
          )}
          <textarea
            aria-label="Proposed internal note"
            className="w-full rounded-md border border-border p-2 bg-background"
            rows={6}
            value={body}
            disabled={generate.isPending}
            onChange={(e) => setBody(e.target.value)}
          />
          <Button
            size="sm"
            type="button"
            disabled={!body.trim() || save.isPending}
            onClick={() => save.mutate({ item: editing ?? undefined, action: editing ? "edit" : "create" })}
          >
            {editing ? "Save new revision" : "Submit for review"}
          </Button>
          {editing && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setBody("");
                setEditing(null);
                setEvidence(version);
              }}
            >
              Discard edit
            </Button>
          )}
          {(generate.error || save.error || proposals.error) && (
            <p role="alert">{save.error?.message ?? generate.error?.message ?? proposals.error?.message}</p>
          )}
          {proposals.data?.map((p) => {
            const active = ["draft", "approved"].includes(p.state);
            const actions: string[] = [];
            if (active && user === p.author_id) actions.push("cancel");
            if (active && admin) actions.push("reject");
            if (active && admin && !p.stale) actions.push(p.state === "draft" ? "approve" : "apply");
            return (
              <div key={p.id} className="space-y-2 border-t border-border pt-2">
                <strong>
                  {roles[p.specialist]} · v{p.revision} · {p.state}
                  {p.applied_target_type ? ` (${p.applied_target_type})` : ""}
                  {p.stale && active ? " · ticket changed" : ""}
                </strong>
                {p.citation_warnings && p.citation_warnings.length > 0 && (
                  <p role="alert" className="text-amber-600 dark:text-amber-400">
                    Citation check: {p.citation_warnings.join("; ")}
                  </p>
                )}
                <p className="whitespace-pre-wrap break-words max-h-60 overflow-auto">{p.content}</p>
                <div className="flex flex-wrap gap-1">
                  {active && user === p.author_id && !p.stale && (
                    <Button
                      size="xs"
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        setEditing(p);
                        setRole(p.specialist);
                        setBody(p.content);
                      }}
                    >
                      Edit
                    </Button>
                  )}
                  {actions.map((action) => (
                    <Button
                      type="button"
                      className="capitalize"
                      size="xs"
                      variant="outline"
                      key={action}
                      disabled={save.isPending}
                      onClick={() => save.mutate({ item: p, action })}
                    >
                      {action === "apply" ? "Apply as internal note" : action}
                    </Button>
                  ))}
                  {p.state === "approved" && admin && !p.stale && p.specialist === "qa" && (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={save.isPending}
                      onClick={() => save.mutate({ item: p, action: "apply", applyMode: "qa_cases" })}
                    >
                      Apply as QA test cases
                    </Button>
                  )}
                  {p.state === "approved" && admin && !p.stale && p.specialist === "docs" && (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={save.isPending}
                      onClick={() => save.mutate({ item: p, action: "apply", applyMode: "doc_draft" })}
                    >
                      Apply as draft doc
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </IssueToolPanel>
  );
}
