import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { request } from "../lib/api/client";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { SelectBox } from "./ui/SelectBox";

type Field = { key: string; label: string; kind: string; required: boolean; restricted: boolean; relation_target?: string };
type CalculatedField = { key: string; label: string; left_field: string; operator: string; right_field: string };
type AppTransition = { from: string; action: string; to: string; allowed_roles?: string[] };
type Definition = {
  name: string;
  receiving: boolean;
  fields: Field[];
  calculated_fields?: CalculatedField[];
  transitions?: AppTransition[];
};
type Version = { slug: string; revision: number; definition: Definition };
type Row = {
  id: string;
  state: string;
  asset_id?: string;
  fields: Record<string, unknown>;
  computed_fields?: Record<string, unknown>;
  revision: number;
};
function field(key: string, label: string, kind = "text", restricted = false): Field {
  return { key, label, kind, required: true, restricted };
}
export const templates: Record<string, Definition> = {
  procurement: {
    name: "Procurement",
    receiving: true,
    fields: [field("item", "Item"), field("reason", "Business reason"), field("cost", "Cost", "number", true)],
  },
  inventory: {
    name: "Inventory",
    receiving: false,
    fields: [field("sku", "SKU"), field("quantity", "Units", "number"), field("location", "Location")],
  },
  onboarding: {
    name: "HR onboarding",
    receiving: false,
    fields: [
      field("employee", "Name"),
      field("start", "Start date", "date"),
      field("manager", "Manager", "text", true),
    ],
  },
  crm: {
    name: "CRM",
    receiving: false,
    fields: [
      field("company", "Company"),
      field("contact", "Contact", "text", true),
      field("next_call", "Next call", "date"),
    ],
  },
};
function Builder({ url, versions, refresh }: { url: string; versions: Version[]; refresh: () => void }) {
  const [slug, setSlug] = useState("procurement");
  const [def, setDef] = useState(templates.procurement);
  const [fieldIds, setFieldIds] = useState(() => templates.procurement.fields.map(() => crypto.randomUUID()));
  const [revision, setRevision] = useState(0);
  const [preview, setPreview] = useState<{ records: number; incompatible: number } | null>(null);
  function load(key: string, value: Definition) {
    setDef(value);
    setFieldIds(value.fields.map(() => crypto.randomUUID()));
    setSlug(key);
    setRevision(versions.find((v) => v.slug === key)?.revision ?? 0);
    setPreview(null);
  }
  const save = useMutation({
    mutationFn: async (preview: boolean) =>
      request<{ revision: number; records: number; incompatible: number }>(url, {
        method: "POST",
        body: JSON.stringify({ slug, revision, definition: def, preview }),
      }),
    onSuccess: (result, check) => {
      if (check) setPreview(result);
      else {
        setPreview(null);
        setRevision(result.revision);
        refresh();
      }
    },
  });
  function update(i: number, patch: Partial<Field>) {
    setDef({ ...def, fields: def.fields.map((f, j) => (i === j ? { ...f, ...patch } : f)) });
    setPreview(null);
  }
  return (
    <details className="space-y-3 rounded-xl border border-border p-3">
      <summary className="cursor-pointer font-semibold">Application builder</summary>
      <fieldset disabled={save.isPending} className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {Object.entries(templates).map(([key, v]) => (
            <Button variant="outline" type="button" size="sm" key={key} onClick={() => load(key, v)}>
              {v.name}
            </Button>
          ))}
        </div>
        <SelectBox
          aria-label="Restore schema"
          value=""
          onChange={(e) => {
            const v = versions[Number(e.target.value)];
            if (v) load(v.slug, v.definition);
          }}
        >
          <option value="" disabled>
            Load a published version as draft
          </option>
          {versions.map((v, i) => (
            <option key={`${v.slug}:${v.revision}`} value={i}>
              {v.slug} · v{v.revision}
            </option>
          ))}
        </SelectBox>
        <div className="grid gap-3 md:grid-cols-2">
          <Input label="App ID (lowercase, underscores)" value={slug} onChange={(e) => load(e.target.value, def)} />
          <Input
            label="App name"
            value={def.name}
            onChange={(e) => {
              setDef({ ...def, name: e.target.value });
              setPreview(null);
            }}
          />
        </div>
        <label>
          <input
            type="checkbox"
            checked={def.receiving}
            onChange={(e) => {
              setDef({ ...def, receiving: e.target.checked });
              setPreview(null);
            }}
          />{" "}
          Receive as asset after approval (requires a public item field)
        </label>
        {def.fields.map((f, i) => (
          <div className="grid items-end gap-2 sm:grid-cols-3 lg:grid-cols-6" key={fieldIds[i]}>
            <Input label="Field ID" value={f.key} onChange={(e) => update(i, { key: e.target.value })} />
            <Input label="Label" value={f.label} onChange={(e) => update(i, { label: e.target.value })} />
            <SelectBox
              aria-label={`Type for ${f.label}`}
              value={f.kind}
              onChange={(e) => update(i, { kind: e.target.value })}
            >
              {["text", "number", "date", "checkbox", "relation"].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </SelectBox>
            <label>
              <input type="checkbox" checked={f.required} onChange={(e) => update(i, { required: e.target.checked })} />{" "}
              Required
            </label>
            <label>
              <input
                type="checkbox"
                checked={f.restricted}
                onChange={(e) => update(i, { restricted: e.target.checked })}
              />{" "}
              Admin read only
            </label>
            <Button
              variant="outline"
              onClick={() => {
                setDef({ ...def, fields: def.fields.filter((_, idx) => idx !== i) });
                setFieldIds(fieldIds.filter((_, idx) => idx !== i));
                setPreview(null);
              }}
            >
              Remove
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              setDef({ ...def, fields: [...def.fields, field("", "")] });
              setFieldIds([...fieldIds, crypto.randomUUID()]);
              setPreview(null);
            }}
          >
            Add field
          </Button>
          <Button variant="outline" onClick={() => save.mutate(true)}>
            Preview migration
          </Button>
          <Button disabled={!preview || preview.incompatible > 0} onClick={() => save.mutate(false)}>
            Publish v{revision + 1}
          </Button>
          <a
            className="p-2 text-primary underline"
            href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(def, null, 2))}`}
            download="schema.json"
          >
            Export schema
          </a>
        </div>
        {preview && (
          <p role="status">
            {preview.records} existing records · {preview.incompatible} require migration · Member view displays{" "}
            {def.fields
              .filter((f) => !f.restricted)
              .map((f) => f.label)
              .join(", ") || "no values"}
          </p>
        )}
        {save.error && <p role="alert">{save.error.message}</p>}
      </fieldset>
    </details>
  );
}
export function calculation(left: unknown, right: unknown, operation: string) {
  if (typeof left !== "number" || typeof right !== "number") return null;
  const value =
    operation === "+"
      ? left + right
      : operation === "-"
        ? left - right
        : operation === "×"
          ? left * right
          : operation === "÷"
            ? left / right
            : NaN;
  return Number.isFinite(value) ? value : null;
}

export function RecordDashboard({
  rows,
  version,
  admin,
  onFilter,
  state,
}: {
  rows: Row[];
  version: Version;
  admin: boolean;
  onFilter: (state: string) => void;
  state: string;
}) {
  const numeric = version.definition.fields.filter((f) => f.kind === "number" && (admin || !f.restricted));
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");
  const [operation, setOperation] = useState("×");
  const visible = rows.filter((r) => !state || r.state === state);
  const current = visible.filter((r) => r.revision === version.revision);
  const active = numeric.some((f) => f.key === left) && numeric.some((f) => f.key === right);
  const values = active
    ? current.map((r) => calculation(r.fields[left], r.fields[right], operation)).filter((v): v is number => v !== null)
    : [];
  const total = values.reduce((sum, v) => sum + v, 0);
  return (
    <section aria-label="Record dashboard" className="space-y-3 rounded-lg bg-muted p-3">
      <h4 className="font-semibold">Record dashboard</h4>
      <p className="text-xs">Most recent {rows.length} accessible records · up to 200</p>
      <div className="flex flex-wrap gap-2">
        {["", ...new Set(rows.map((r) => r.state))].map((key) => (
          <button
            type="button"
            className="rounded border border-border bg-card px-3 py-2 capitalize aria-pressed:ring-2 aria-pressed:ring-primary"
            aria-pressed={key === state}
            key={key}
            onClick={() => onFilter(key)}
          >
            {key || "All"} · {key ? rows.filter((r) => r.state === key).length : rows.length}
          </button>
        ))}
      </div>
      {numeric.length > 0 && (
        <details>
          <summary>Calculate across visible v{version.revision} records</summary>
          <div className="flex flex-wrap items-center gap-2 py-2">
            <SelectBox aria-label="First field" value={left} onChange={(e) => setLeft(e.target.value)}>
              <option value="">Select field</option>
              {numeric.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </SelectBox>
            <SelectBox aria-label="Operation" value={operation} onChange={(e) => setOperation(e.target.value)}>
              {["+", "-", "×", "÷"].map((op) => (
                <option key={op}>{op}</option>
              ))}
            </SelectBox>
            <SelectBox aria-label="Second field" value={right} onChange={(e) => setRight(e.target.value)}>
              <option value="">Select field</option>
              {numeric.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </SelectBox>
          </div>
          {active && (
            <p role="status">
              Sum · {values.length && Number.isFinite(total) ? total.toLocaleString() : "Unavailable"} · {values.length}{" "}
              calculated · {visible.length - values.length} excluded
            </p>
          )}
          <p className="text-xs">
            Calculated per record before summing. Earlier versions, missing values and undefined results are excluded.
            This preview does not edit records.
          </p>
        </details>
      )}
    </section>
  );
}
function Records({
  url,
  version,
  versions,
  admin,
}: {
  url: string;
  version: Version;
  versions: Version[];
  admin: boolean;
}) {
  const [filter, setFilter] = useState("");
  const endpoint = `${url}/${version.slug}/records`;
  const rows = useQuery({ queryKey: [endpoint, admin, version.revision], queryFn: () => request<Row[]>(endpoint) });
  const mutation = useMutation({
    mutationFn: ({ path, data }: { path: string; data: unknown }) =>
      request(endpoint + path, { method: "POST", body: JSON.stringify(data) }),
    onSuccess: () => rows.refetch(),
  });
  return (
    <div className="space-y-3">
      <form
        className="grid gap-3 items-end sm:grid-cols-2 lg:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const data = new FormData(form);
          const fields: Record<string, unknown> = {};
          for (const f of version.definition.fields) {
            const value = data.get(f.key);
            if (f.kind === "checkbox") fields[f.key] = !!value;
            else if (value) fields[f.key] = f.kind === "number" ? Number(value) : value;
          }
          mutation.mutate(
            { path: "", data: { revision: version.revision, fields, operation_id: crypto.randomUUID() } },
            { onSuccess: () => form.reset() },
          );
        }}
      >
        {version.definition.fields.map((f) =>
          f.kind === "checkbox" ? (
            <label key={f.key}>
              <input type="checkbox" name={f.key} />
              {f.label}
            </label>
          ) : (
            <Input
              key={f.key}
              label={f.label + (f.restricted ? " · Admin read only" : "")}
              type={f.kind === "relation" ? "text" : f.kind}
              placeholder={f.kind === "relation" ? "Related asset or record UUID" : undefined}
              step={f.kind === "number" ? "any" : undefined}
              name={f.key}
              required={f.required}
            />
          ),
        )}
        <Button type="submit" disabled={mutation.isPending}>
          Submit record
        </Button>
      </form>
      {(rows.error || mutation.error) && <p role="alert">{rows.error?.message ?? mutation.error?.message}</p>}
      {rows.data && (
        <RecordDashboard rows={rows.data} version={version} admin={admin} onFilter={setFilter} state={filter} />
      )}
      {rows.data
        ?.filter((row) => !filter || row.state === filter)
        .map((row) => {
          const schema = versions.find((v) => v.slug === version.slug && v.revision === row.revision)?.definition;
          const customActions = (schema?.transitions ?? [])
            .filter((tr) => tr.from === row.state)
            .map((tr) => tr.action);
          const actions =
            customActions.length > 0
              ? customActions
              : row.state === "submitted"
                ? ["approve", "decline"]
                : schema?.receiving && row.state === "approved"
                  ? ["receive"]
                  : [];
          const computedEntries = Object.entries(row.computed_fields ?? {});
          return (
            <article className="rounded-lg border border-border p-3 space-y-2" key={row.id}>
              <strong>
                {row.state} · v{row.revision}
              </strong>
              {schema?.fields
                .filter((f) => Object.keys(row.fields).includes(f.key))
                .map((f) => (
                  <p className="break-words" key={f.key}>
                    {f.label} · {String(row.fields[f.key])}
                  </p>
                ))}
              {computedEntries.map(([ck, cv]) => (
                <p className="break-words text-xs text-muted-foreground" key={ck}>
                  Calculated · {ck}: {String(cv)}
                </p>
              ))}
              {row.asset_id && <p>Linked asset · PUR-{row.id}</p>}
              {(admin || customActions.length > 0) &&
                actions.map((action) => (
                  <Button
                    key={action}
                    size="sm"
                    className="mr-2 capitalize"
                    variant="outline"
                    disabled={mutation.isPending}
                    onClick={() => mutation.mutate({ path: `/${row.id}`, data: { action } })}
                  >
                    {action}
                  </Button>
                ))}
            </article>
          );
        })}
    </div>
  );
}
export function WorkspaceApps({ workspace, admin }: { workspace: string; admin: boolean }) {
  const url = `/workspaces/${workspace}/apps`;
  const [slug, setSlug] = useState("");
  const versions = useQuery({ queryKey: [url], queryFn: () => request<Version[]>(url) });
  if (versions.error) return <p role="alert">{versions.error.message}</p>;
  if (!versions.data) return <p>Loading applications…</p>;
  const latest = versions.data.filter((v, i, rows) => rows.findIndex((x) => x.slug === v.slug) === i);
  const selected = latest.find((v) => v.slug === slug) ?? latest[0];
  return (
    <div className="space-y-4">
      {admin && <Builder url={url} versions={versions.data} refresh={() => void versions.refetch()} />}
      {selected ? (
        <>
          <SelectBox aria-label="Application" value={selected.slug} onChange={(e) => setSlug(e.target.value)}>
            {latest.map((v) => (
              <option key={v.slug} value={v.slug}>
                {v.definition.name} · v{v.revision}
              </option>
            ))}
          </SelectBox>
          <Records
            key={`${selected.slug}:${selected.revision}`}
            url={url}
            version={selected}
            versions={versions.data}
            admin={admin}
          />
        </>
      ) : (
        <p>No published apps.</p>
      )}
    </div>
  );
}
