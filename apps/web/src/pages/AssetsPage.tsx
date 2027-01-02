import { useCallback, useEffect, useState } from "react";
import { Database, GitFork, Plus, Server, Trash2 } from "lucide-react";
import { useWorkspace } from "../context/WorkspaceContext";
import { useToast } from "../components/ui/Toast";
import { Button } from "../components/ui/Button";
import { SelectBox } from "../components/ui/SelectBox";
import {
  type AssetItem,
  type AssetRelation,
  type AssetSchema,
  serviceDeskApi,
} from "../lib/serviceDeskApi";

export function AssetsPage() {
  const { currentWorkspace } = useWorkspace();
  const { toast } = useToast();
  const wsId = currentWorkspace?.id;

  const [schemas, setSchemas] = useState<AssetSchema[]>([]);
  const [assets, setAssets] = useState<AssetItem[]>([]);
  const [relations, setRelations] = useState<AssetRelation[]>([]);
  const [selectedSchemaId, setSelectedSchemaId] = useState<string>("");
  const [search, setSearch] = useState("");

  const [schemaName, setSchemaName] = useState("");
  const [schemaDesc, setSchemaDesc] = useState("");

  const [assetName, setAssetName] = useState("");
  const [assetKey, setAssetKey] = useState("");
  const [assetSchemaId, setAssetSchemaId] = useState("");
  const [assetStatus, setAssetStatus] = useState("active");
  const [assetAttrs, setAssetAttrs] = useState("");

  const [relSource, setRelSource] = useState("");
  const [relTarget, setRelTarget] = useState("");
  const [relType, setRelType] = useState("depends_on");

  const loadAll = useCallback(async () => {
    if (!wsId) return;
    try {
      const [s, a, r] = await Promise.all([
        serviceDeskApi.cmdb.listSchemas(wsId),
        serviceDeskApi.cmdb.listAssets(wsId, {
          schema_id: selectedSchemaId || undefined,
          q: search.trim() || undefined,
        }),
        serviceDeskApi.cmdb.listRelations(wsId),
      ]);
      setSchemas(s);
      setAssets(a);
      setRelations(r);
      if (!assetSchemaId && s[0]) setAssetSchemaId(s[0].id);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to load CMDB assets", "error");
    }
  }, [wsId, selectedSchemaId, search, assetSchemaId, toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  if (!wsId) {
    return <p className="p-6 text-sm text-muted-foreground">Select a workspace to manage Assets & CMDB.</p>;
  }

  const handleCreateSchema = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schemaName.trim()) return;
    try {
      await serviceDeskApi.cmdb.createSchema(wsId, {
        name: schemaName.trim(),
        description: schemaDesc.trim() || undefined,
      });
      setSchemaName("");
      setSchemaDesc("");
      toast("Asset schema created", "success");
      await loadAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to create schema", "error");
    }
  };

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assetName.trim() || !assetSchemaId) return;
    let parsedAttrs: Record<string, unknown> = {};
    if (assetAttrs.trim()) {
      try {
        parsedAttrs = JSON.parse(assetAttrs);
      } catch {
        toast("Attributes must be valid JSON (e.g. {\"region\":\"us-east\"})", "error");
        return;
      }
    }
    try {
      await serviceDeskApi.cmdb.createAsset(wsId, {
        schema_id: assetSchemaId,
        asset_key: assetKey.trim() || undefined,
        name: assetName.trim(),
        status: assetStatus,
        attributes: parsedAttrs,
      });
      setAssetName("");
      setAssetKey("");
      setAssetAttrs("");
      toast("Asset added to CMDB", "success");
      await loadAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to add asset", "error");
    }
  };

  const handleCreateRelation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!relSource || !relTarget) return;
    try {
      await serviceDeskApi.cmdb.createRelation(wsId, {
        source_asset_id: relSource,
        target_asset_id: relTarget,
        relation_type: relType,
      });
      toast("Dependency relation linked", "success");
      await loadAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to link assets", "error");
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
            <Database className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-foreground">Assets & CMDB</h1>
            <p className="text-sm text-muted-foreground">
              Track servers, laptops, services, licenses, and infrastructure dependencies for incident & change impact analysis.
            </p>
          </div>
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="space-y-4 rounded-xl border border-border bg-card p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Server className="h-4 w-4 text-primary" />
            Object Schemas ({schemas.length})
          </h2>
          <form onSubmit={(e) => void handleCreateSchema(e)} className="space-y-2">
            <input
              type="text"
              required
              aria-label="New schema name"
              value={schemaName}
              onChange={(e) => setSchemaName(e.target.value)}
              placeholder="e.g. Server, Laptop, Microservice"
              className="w-full rounded-lg border border-border bg-background px-3 py-1.5 text-sm"
            />
            <input
              type="text"
              aria-label="Schema description"
              value={schemaDesc}
              onChange={(e) => setSchemaDesc(e.target.value)}
              placeholder="Description (optional)"
              className="w-full rounded-lg border border-border bg-background px-3 py-1.5 text-sm"
            />
            <Button type="submit" size="sm" className="w-full">
              <Plus className="mr-1 h-3.5 w-3.5" />
              Add Schema
            </Button>
          </form>

          <div className="space-y-1.5">
            <button
              type="button"
              onClick={() => setSelectedSchemaId("")}
              className={`w-full rounded-lg px-3 py-2 text-left text-sm ${
                selectedSchemaId === "" ? "bg-primary/10 font-semibold text-primary" : "hover:bg-secondary/50"
              }`}
            >
              All Schemas ({assets.length})
            </button>
            {schemas.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-secondary/40">
                <button
                  type="button"
                  onClick={() => setSelectedSchemaId(s.id)}
                  className={`flex-1 text-left text-sm ${
                    selectedSchemaId === s.id ? "font-semibold text-primary" : "text-foreground"
                  }`}
                >
                  {s.name}
                </button>
                <button
                  type="button"
                  aria-label={`Delete schema ${s.name}`}
                  onClick={() => {
                    if (!window.confirm(`Delete schema “${s.name}”? Only empty schemas can be deleted.`)) return;
                    void serviceDeskApi.cmdb.deleteSchema(wsId, s.id).then(() => {
                      if (selectedSchemaId === s.id) setSelectedSchemaId("");
                      if (assetSchemaId === s.id) setAssetSchemaId("");
                      return loadAll();
                    }).catch(err => toast(err.message, "error"));
                  }}
                  className="rounded p-1 text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-4 rounded-xl border border-border bg-card p-4 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">CMDB Inventory ({assets.length})</h2>
            <input
              type="text"
              aria-label="Filter assets"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by key or name…"
              className="rounded-lg border border-border bg-background px-3 py-1.5 text-sm"
            />
          </div>

          <form onSubmit={(e) => void handleCreateAsset(e)} className="grid gap-2 rounded-lg border border-border/70 bg-secondary/20 p-3 sm:grid-cols-2">
            <SelectBox
              fullWidth
              aria-label="Asset schema"
              value={assetSchemaId}
              onChange={(e) => setAssetSchemaId(e.target.value)}
            >
              <option value="">Choose schema…</option>
              {schemas.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </SelectBox>
            <input
              type="text"
              required
              aria-label="Asset name"
              value={assetName}
              onChange={(e) => setAssetName(e.target.value)}
              placeholder="Asset name (e.g. prod-db-01)"
              className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm"
            />
            <input
              type="text"
              aria-label="Asset key"
              value={assetKey}
              onChange={(e) => setAssetKey(e.target.value)}
              placeholder="Key (optional, auto AST-N)"
              className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm"
            />
            <SelectBox
              fullWidth
              aria-label="Asset status"
              value={assetStatus}
              onChange={(e) => setAssetStatus(e.target.value)}
            >
              <option value="active">Active</option>
              <option value="maintenance">Maintenance</option>
              <option value="degraded">Degraded</option>
              <option value="retired">Retired</option>
            </SelectBox>
            <input
              type="text"
              aria-label="Custom JSON attributes"
              value={assetAttrs}
              onChange={(e) => setAssetAttrs(e.target.value)}
              placeholder='Attributes JSON (optional, e.g. {"ip":"10.0.1.5"})'
              className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm sm:col-span-2"
            />
            <div className="sm:col-span-2 flex justify-end">
              <Button type="submit" size="sm" disabled={!assetSchemaId}>
                <Plus className="mr-1 h-3.5 w-3.5" />
                Create Asset
              </Button>
            </div>
          </form>

          <div className="divide-y divide-border rounded-lg border border-border">
            {assets.length === 0 ? (
              <p className="p-6 text-center text-sm text-muted-foreground">No assets yet. Create a schema and add your first asset.</p>
            ) : (
              assets.map((a) => (
                <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
                  <div>
                    <span className="mr-2 font-mono text-xs font-semibold text-primary">{a.asset_key}</span>
                    <span className="font-medium text-foreground">{a.name}</span>
                    <span className="ml-2 rounded bg-secondary px-1.5 py-0.5 text-xs text-muted-foreground">{a.schema_name}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-secondary px-2 py-0.5 text-xs capitalize">{a.status}</span>
                    <button
                      type="button"
                      aria-label={`Delete asset ${a.name}`}
                      onClick={() => void serviceDeskApi.cmdb.deleteAsset(wsId, a.id).then(loadAll)}
                      className="rounded p-1 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      <section className="space-y-4 rounded-xl border border-border bg-card p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <GitFork className="h-4 w-4 text-primary" />
          Dependency Graph ({relations.length})
        </h2>
        <form onSubmit={(e) => void handleCreateRelation(e)} className="grid gap-2 sm:grid-cols-4">
          <SelectBox
            fullWidth
            aria-label="Source asset"
            value={relSource}
            onChange={(e) => setRelSource(e.target.value)}
          >
            <option value="">Source asset…</option>
            {assets.map((a) => (
              <option key={a.id} value={a.id}>{a.asset_key} · {a.name}</option>
            ))}
          </SelectBox>
          <SelectBox
            fullWidth
            aria-label="Relation type"
            value={relType}
            onChange={(e) => setRelType(e.target.value)}
          >
            <option value="depends_on">depends_on</option>
            <option value="hosted_on">hosted_on</option>
            <option value="connects_to">connects_to</option>
            <option value="owned_by">owned_by</option>
          </SelectBox>
          <SelectBox
            fullWidth
            aria-label="Target asset"
            value={relTarget}
            onChange={(e) => setRelTarget(e.target.value)}
          >
            <option value="">Target asset…</option>
            {assets.map((a) => (
              <option key={a.id} value={a.id}>{a.asset_key} · {a.name}</option>
            ))}
          </SelectBox>
          <Button type="submit" size="sm" disabled={!relSource || !relTarget}>
            Link Dependency
          </Button>
        </form>
        {relations.length > 0 && (
          <div className="divide-y divide-border rounded-lg border border-border">
            {relations.map((r) => (
              <div key={r.id} className="flex items-center justify-between px-3 py-2 text-sm">
                <span>
                  <span className="font-mono text-xs text-primary">{r.source_key}</span> {r.source_name}{" "}
                  <span className="mx-1 rounded bg-secondary px-1.5 py-0.5 font-mono text-xs">{r.relation_type}</span>{" "}
                  <span className="font-mono text-xs text-primary">{r.target_key}</span> {r.target_name}
                </span>
                <button
                  type="button"
                  aria-label="Remove relation"
                  onClick={() => void serviceDeskApi.cmdb.deleteRelation(wsId, r.id).then(loadAll)}
                  className="rounded p-1 text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
