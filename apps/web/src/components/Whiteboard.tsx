import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ApiError, request } from "../lib/api/client";
import { issuePath } from "../lib/issueLinks";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";

type Draft = { id: string; body: string; x: number; y: number; revision: number; kind?: string };
type Note = Draft & { author: string; converted: boolean; issue_id?: string };
type Snapshot = { id: string; name: string; node_count: number; created_at: string };
function blank(index: number): Draft {
  return {
    id: crypto.randomUUID(),
    body: "",
    x: 20 + (index % 4) * 210,
    y: Math.min(2000, 20 + Math.floor(index / 4) * 160),
    revision: 0,
  };
}
function read(key: string): Draft[] {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "[]");
  } catch {
    return [];
  }
}
export function Whiteboard({ project, user }: { project: string; user: string }) {
  const url = `/projects/${project}/whiteboard`;
  const key = `kanbrix:pending-board:${user}:${project}`;
  const [pending, setPending] = useState(() => read(key));
  const [draft, setDraft] = useState(() => blank(0));
  const query = useQuery({
    queryKey: ["board-notes", user, project],
    queryFn: () => request<Note[]>(url),
    refetchInterval: 5000,
    retry: false,
    refetchOnReconnect: "always",
  });
  const [error, setError] = useState("");
  const [online, setOnline] = useState(navigator.onLine);
  const [retry, setRetry] = useState(0);
  const notes = query.data ?? [];
  const denied = query.error instanceof ApiError && [401, 403, 404].includes(query.error.status);
  const [conflict, setConflict] = useState<Draft | null>(null);
  useEffect(() => {
    const reconnect = () => {
      setOnline(true);
      setError("");
    };
    const disconnect = () => setOnline(false);
    window.addEventListener("online", reconnect);
    window.addEventListener("offline", disconnect);
    return () => {
      window.removeEventListener("online", reconnect);
      window.removeEventListener("offline", disconnect);
    };
  }, []);
  useEffect(() => {
    if (denied) {
      localStorage.removeItem(key);
      setPending([]);
      setDraft(blank(0));
      setConflict(null);
    }
  }, [key, denied]);
  const refresh = query.refetch;
  const authorized = query.isSuccess;
  useEffect(() => {
    if (!online || !authorized || !pending.length || conflict || retry < 0) return;
    const item = pending[0];
    let stopped = false;
    async function sync() {
      try {
        await request(url, { method: "POST", body: JSON.stringify(item) });
        if (stopped) return;
        const next = pending.slice(1);
        localStorage.setItem(key, JSON.stringify(next));
        setPending(next);
        setError("");
        void refresh();
      } catch (e) {
        if (stopped) return;
        if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
          localStorage.removeItem(key);
          setPending([]);
          setDraft(blank(0));
          void refresh();
        }
        if (e instanceof ApiError && e.status === 409) {
          setConflict(item);
          void refresh();
        }
        setError(e instanceof Error ? e.message : "Sync failed");
      }
    }
    void sync();
    return () => {
      stopped = true;
    };
  }, [online, authorized, pending, url, key, conflict, refresh, retry]);
  const [selected, setSelected] = useState<Record<string, number>>({});
  const [snapOpen, setSnapOpen] = useState(false);
  const [snapName, setSnapName] = useState("");
  const snapshots = useQuery({
    queryKey: ["board-snapshots", project],
    enabled: snapOpen,
    queryFn: () => request<Snapshot[]>(`${url}/snapshots`),
  });
  const saveSnapshot = useMutation({
    mutationFn: () => request(`${url}/snapshots`, { method: "POST", body: JSON.stringify({ name: snapName }) }),
    onSuccess: () => {
      setSnapName("");
      void snapshots.refetch();
    },
  });
  const restoreSnapshot = useMutation({
    mutationFn: (id: string) => request(`${url}/snapshots/${id}/restore`, { method: "POST" }),
    onSuccess: () => void refresh(),
  });
  const convert = useMutation({
    mutationFn: async (items: [string, number][]) => {
      let completed = 0;
      for (const [id, revision] of items) {
        await request(`${url}/${id}/convert`, { method: "POST", body: JSON.stringify({ revision }) });
        completed++;
        setSelected((previous) => {
          const next = { ...previous };
          delete next[id];
          return next;
        });
      }
      return completed;
    },
    onSettled: () => refresh(),
  });
  const batch = Object.entries(selected);
  const stale = batch.some(
    ([id, revision]) =>
      !notes.some((n) => n.id === id && !n.converted && n.revision === revision) || pending.some((p) => p.id === id),
  );
  function queue() {
    try {
      const next = [...pending, draft];
      localStorage.setItem(key, JSON.stringify(next));
      setPending(next);
      setDraft(blank(notes.length + next.length));
    } catch {
      setError("Browser storage unavailable. Your draft has not been sent.");
    }
  }
  function resolve(rebase: boolean) {
    const current = notes.find((n) => n.id === conflict?.id);
    const next = pending.slice(1);
    if (rebase && current && conflict && !current.converted) next.unshift({ ...conflict, revision: current.revision });
    localStorage.setItem(key, JSON.stringify(next));
    setPending(next);
    setConflict(null);
    setError("");
  }
  if (denied) return <p role="alert">Access removed. Pending board edits cleared.</p>;
  const latest = notes.find((n) => n.id === conflict?.id);
  return (
    <div className="space-y-3">
      <p>
        {online ? "Refreshes every 5 seconds" : "Offline"} · {pending.length} pending · Unsynced edits are stored on
        this device for your account.
      </p>
      {(error || query.error || convert.error) && (
        <p role="alert">
          {error || query.error?.message || convert.error?.message}{" "}
          <button
            type="button"
            className="underline"
            onClick={() => {
              void refresh();
              setRetry((r) => r + 1);
            }}
          >
            Retry
          </button>
        </p>
      )}
      {conflict && (
        <div className="rounded border border-border p-3">
          <p>
            Saved · {latest?.body ?? "Unavailable"} ({latest?.x}, {latest?.y})
          </p>
          <p>
            Your edit · {conflict.body} ({conflict.x}, {conflict.y})
          </p>
          <Button variant="outline" onClick={() => resolve(false)}>
            Keep saved note
          </Button>
          {latest && !latest.converted && (
            <Button onClick={() => resolve(true)}>Apply my edit over this revision</Button>
          )}
        </div>
      )}
      <form
        className="grid items-end gap-2 sm:grid-cols-[1fr_6rem_6rem_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          queue();
        }}
      >
        <Input
          label="Note"
          required
          minLength={2}
          maxLength={2000}
          value={draft.body}
          onChange={(e) => setDraft({ ...draft, body: e.target.value })}
        />
        {(["x", "y"] as const).map((axis) => (
          <Input
            key={axis}
            label={axis.toUpperCase()}
            type="number"
            required
            min={0}
            max={2000}
            value={draft[axis]}
            onChange={(e) => setDraft({ ...draft, [axis]: Number(e.target.value) })}
          />
        ))}
        <Button type="submit" disabled={draft.body.trim().length < 2 || pending.some((n) => n.id === draft.id)}>
          {draft.revision ? "Update" : "Add note"}
        </Button>
      </form>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {(["sticky", "shape", "frame"] as const).map((k) => (
          <Button
            key={k}
            type="button"
            size="xs"
            variant={(draft.kind ?? "sticky") === k ? "default" : "outline"}
            onClick={() => setDraft({ ...draft, kind: k })}
          >
            {k}
          </Button>
        ))}
        <details className="ml-auto" onToggle={(e) => setSnapOpen(e.currentTarget.open)}>
          <summary className="cursor-pointer font-medium">Snapshots</summary>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Input
              aria-label="Snapshot name"
              placeholder="Snapshot name"
              value={snapName}
              onChange={(e) => setSnapName(e.target.value)}
            />
            <Button
              type="button"
              size="xs"
              disabled={!snapName.trim() || saveSnapshot.isPending}
              onClick={() => saveSnapshot.mutate()}
            >
              Save snapshot
            </Button>
            {snapshots.data?.map((sn) => (
              <Button
                key={sn.id}
                type="button"
                size="xs"
                variant="outline"
                disabled={restoreSnapshot.isPending}
                onClick={() => restoreSnapshot.mutate(sn.id)}
              >
                Restore {sn.name} ({sn.node_count})
              </Button>
            ))}
          </div>
        </details>
      </div>
      {draft.revision > 0 && (
        <Button variant="ghost" onClick={() => setDraft(blank(notes.length))}>
          Cancel edit
        </Button>
      )}
      <section
        className="relative h-80 overflow-auto rounded-xl border border-border bg-muted"
        aria-label="Note canvas"
      >
        {notes.map((n) => (
          <button
            type="button"
            key={n.id}
            style={{ left: n.x, top: n.y }}
            onClick={() => setDraft({ id: n.id, body: n.body, x: n.x, y: n.y, revision: n.revision })}
            disabled={n.converted}
            className="absolute h-36 w-48 overflow-auto rounded-lg bg-amber-100 p-3 text-left text-sm text-amber-950 shadow-sm focus-visible:ring-2 focus-visible:ring-primary"
          >
            <span className="block text-xs">
              {n.author} · v{n.revision}
            </span>
            {n.body}
          </button>
        ))}
      </section>
      <h4 className="font-semibold">Board outline</h4>
      {batch.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap">
          <Button size="sm" disabled={stale || !online || convert.isPending} onClick={() => convert.mutate(batch)}>
            Convert {batch.length} selected to issues
          </Button>
          <Button size="sm" variant="outline" disabled={convert.isPending} onClick={() => setSelected({})}>
            Clear selection
          </Button>
          {stale && <p role="alert">A selected note changed. Clear the selection and review the current notes.</p>}
          <p className="text-xs">Each conversion saves separately. If one fails, later notes remain selected.</p>
        </div>
      )}
      {convert.isSuccess && (
        <p role="status">
          Converted {convert.data} {convert.data === 1 ? "note" : "notes"}.
        </p>
      )}
      {notes.map((n) => (
        <div key={n.id} className="flex flex-wrap gap-2 items-center text-xs">
          <span className="flex-1 break-words">
            {n.body} ({n.x}, {n.y})
          </span>
          {n.converted ? (
            n.issue_id ? (
              <a className="text-primary underline" href={issuePath(n.issue_id)}>
                Open issue
              </a>
            ) : (
              <span>Converted</span>
            )
          ) : (
            <>
              <input
                type="checkbox"
                aria-label={`Select ${n.body}`}
                checked={selected[n.id] !== undefined}
                disabled={convert.isPending || pending.some((p) => p.id === n.id)}
                onChange={(e) => {
                  const next = { ...selected };
                  if (e.target.checked) next[n.id] = n.revision;
                  else delete next[n.id];
                  setSelected(next);
                }}
              />
              <Button
                size="xs"
                variant="outline"
                onClick={() => setDraft({ id: n.id, body: n.body, x: n.x, y: n.y, revision: n.revision })}
              >
                Edit or move
              </Button>
              <Button
                size="xs"
                disabled={!online || convert.isPending || pending.some((p) => p.id === n.id)}
                onClick={() => convert.mutate([[n.id, n.revision]])}
              >
                Convert to issue
              </Button>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
