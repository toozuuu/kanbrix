import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { request } from "../../lib/api/client";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { SelectBox } from "../ui/SelectBox";
import { IssueToolPanel } from "./IssueTools";

type Packet = { id: string; incoming: boolean; payload: string; signature: string };
type Delivery = {
  id: string;
  target_url: string;
  status: string;
  attempts: number;
  http_status?: number | null;
  last_error?: string | null;
};
type Channel = {
  id: string;
  public_key: string;
  peer_key?: string;
  peer_endpoint?: string | null;
  field_mapping?: Record<string, unknown>;
  revoked: boolean;
  messages: Packet[];
  deliveries?: Delivery[];
};
export function TicketExchange({ issue }: { issue: string }) {
  const [open, setOpen] = useState(false);
  const url = `/issues/${issue}/exchange`;
  const query = useQuery({ queryKey: [url], enabled: open, queryFn: () => request<Channel[]>(url) });
  const send = useMutation({
    mutationFn: async (data: Record<string, unknown>) => request(url, { method: "POST", body: JSON.stringify(data) }),
    onSuccess: () => query.refetch(),
  });
  return (
    <IssueToolPanel title="Partner exchange" onToggle={setOpen}>
      {open && (
        <div className="space-y-2 text-xs">
          <p>
            Each admin creates a channel and verifies the other public key out of band. Transfer signed messages
            manually. Never include private information. Revoking stops local imports and exports. Copies held by
            partners remain.
          </p>
          <Button type="button" size="xs" disabled={send.isPending} onClick={() => send.mutate({ action: "create" })}>
            Create channel
          </Button>
          {(query.error || send.error) && <p role="alert">{query.error?.message ?? send.error?.message}</p>}
          {query.data?.map((channel) => (
            <Partner key={channel.id} channel={channel} busy={send.isPending} act={send.mutate} />
          ))}
        </div>
      )}
    </IssueToolPanel>
  );
}
function Partner({
  channel: c,
  busy,
  act,
}: {
  channel: Channel;
  busy: boolean;
  act: (v: Record<string, unknown>) => void;
}) {
  const [raw, setRaw] = useState("");
  const [peer, setPeer] = useState("");
  const [kind, setKind] = useState("escalation");
  const [body, setBody] = useState("");
  const [endpoint, setEndpoint] = useState(c.peer_endpoint ?? "");
  const [mapping, setMapping] = useState(() => JSON.stringify(c.field_mapping ?? {}, null, 2));
  const [mappingError, setMappingError] = useState("");
  let packet: { payload: string; signature: string } | undefined;
  let preview = "";
  try {
    const parsed = JSON.parse(raw);
    const event = JSON.parse(parsed.payload);
    if (typeof event.kind === "string" && typeof event.text === "string" && typeof parsed.signature === "string") {
      packet = { payload: parsed.payload, signature: parsed.signature };
      preview = `${event.kind} · ${event.text}`;
    }
  } catch {}
  const command = (action: string, data: Record<string, unknown> = {}) => act({ ...data, action, channel: c.id });
  return (
    <div className="space-y-2 border-t border-border py-2 break-all">
      <p>Local key · {c.public_key}</p>
      {c.peer_key && <p>Peer · {c.peer_key}</p>}
      {c.messages.map((m) => {
        const e = JSON.parse(m.payload);
        return (
          <details key={m.id}>
            <summary className="cursor-pointer">
              {m.incoming ? "Received" : "Outgoing"} #{e.sequence} · {e.kind}
            </summary>
            <p>{e.text}</p>
            {!m.incoming && !c.revoked && (
              <textarea
                aria-label="Signed package"
                readOnly
                className="w-full bg-muted"
                value={JSON.stringify({ payload: m.payload, signature: m.signature })}
              />
            )}
          </details>
        );
      })}
      {c.revoked ? (
        <strong>Revoked</strong>
      ) : (
        <>
          {!c.peer_key ? (
            <>
              <Input label="Verified partner key" value={peer} onChange={(e) => setPeer(e.target.value)} />
              <Button size="xs" type="button" disabled={busy || !peer} onClick={() => command("pair", { peer })}>
                Pair
              </Button>
            </>
          ) : (
            <>
              <SelectBox value={kind} aria-label="Event" onChange={(e) => setKind(e.target.value)}>
                {["escalation", "reply", "status", "acknowledgment", "declined"].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </SelectBox>
              <textarea
                aria-label="Public message"
                className="w-full bg-muted p-2"
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
              <p>
                Outgoing · {kind} · {body}
              </p>
              <Button
                type="button"
                size="xs"
                disabled={busy || !body.trim()}
                onClick={() =>
                  command("send", { kind, text: body, sequence: c.messages.filter((m) => !m.incoming).length + 1 })
                }
              >
                Sign for export
              </Button>
              <textarea
                aria-label="Incoming signed package"
                placeholder="Paste signed JSON"
                className="w-full bg-muted p-2"
                value={raw}
                onChange={(e) => setRaw(e.target.value)}
              />
              {raw && <p>Unverified · {preview || "Invalid package"}</p>}
              <Button type="button" size="xs" disabled={busy || !packet} onClick={() => command("accept", packet)}>
                Verify and accept
              </Button>
              <details className="rounded border border-border p-2">
                <summary className="cursor-pointer font-medium">
                  Automatic HTTP delivery &amp; field mapping
                </summary>
                <div className="mt-2 space-y-2">
                  <Input
                    label="Peer receive endpoint URL (optional)"
                    placeholder="https://partner.example/api/v1/exchange/receive/..."
                    value={endpoint}
                    onChange={(e) => setEndpoint(e.target.value)}
                  />
                  <label className="block">
                    Field mapping JSON
                    <textarea
                      aria-label="Field mapping JSON"
                      className="mt-1 w-full rounded bg-muted p-2 font-mono text-[11px]"
                      rows={3}
                      value={mapping}
                      onChange={(e) => {
                        setMapping(e.target.value);
                        setMappingError("");
                      }}
                    />
                  </label>
                  {mappingError && <p role="alert" className="text-destructive">{mappingError}</p>}
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      try {
                        const parsed = JSON.parse(mapping || "{}");
                        command("configure", {
                          peer_endpoint: endpoint.trim() || null,
                          field_mapping: parsed,
                        });
                      } catch {
                        setMappingError("Field mapping must be valid JSON");
                      }
                    }}
                  >
                    Save transport config
                  </Button>
                  {c.deliveries && c.deliveries.length > 0 && (
                    <div className="space-y-1 border-t border-border pt-2">
                      <p className="font-medium">Delivery receipts</p>
                      {c.deliveries.map((d) => (
                        <div key={d.id} className="flex flex-wrap items-center justify-between gap-1">
                          <span>
                            {d.status} · {d.attempts} attempt(s)
                            {d.http_status ? ` · HTTP ${d.http_status}` : ""}
                            {d.last_error ? ` · ${d.last_error}` : ""}
                          </span>
                          {d.status === "failed" && d.attempts < 5 && (
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              disabled={busy}
                              onClick={() => command("retry_delivery", { delivery_id: d.id })}
                            >
                              Retry delivery
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </details>
            </>
          )}
          <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => command("revoke")}>
            Revoke channel
          </Button>
        </>
      )}
    </div>
  );
}
