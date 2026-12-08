import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, Package, Plus, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { Modal } from "../components/ui/Modal";
import { ProjectSpinner } from "../components/ui/ProjectSpinner";
import { SelectBox } from "../components/ui/SelectBox";
import { useToast } from "../components/ui/Toast";
import { useWorkspace } from "../context/WorkspaceContext";
import { type RegistryPackage, packagesApi } from "../lib/api/git";
import { copyTextToClipboard } from "../lib/utils";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

export function PackagesPage() {
  const { currentWorkspace } = useWorkspace();
  const { toast } = useToast();
  const client = useQueryClient();

  const workspaceId = currentWorkspace?.id;
  const workspaceSlug = currentWorkspace?.slug ?? "workspace";
  const canEdit =
    currentWorkspace?.role === "Owner" ||
    currentWorkspace?.role === "Admin" ||
    currentWorkspace?.role === "Member";
  const canManage =
    currentWorkspace?.role === "Owner" || currentWorkspace?.role === "Admin";

  const [ecosystem, setEcosystem] = useState<string>("all");
  const [selectedPkgId, setSelectedPkgId] = useState<string | null>(null);
  const [showUpload, setShowUpload] = useState(false);

  // Upload form
  const [upEco, setUpEco] = useState<RegistryPackage["ecosystem"]>("generic");
  const [upName, setUpName] = useState("");
  const [upVersion, setUpVersion] = useState("1.0.0");
  const [upDesc, setUpDesc] = useState("");
  const [upFile, setUpFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  const listKey = ["workspace-packages", workspaceId, ecosystem];
  const packagesQuery = useQuery({
    queryKey: listKey,
    enabled: Boolean(workspaceId),
    queryFn: () => packagesApi.list(workspaceId!, ecosystem),
  });

  const versionsQuery = useQuery({
    queryKey: ["package-versions", workspaceId, selectedPkgId],
    enabled: Boolean(workspaceId && selectedPkgId),
    queryFn: () => packagesApi.listVersions(workspaceId!, selectedPkgId!),
  });

  const selectedPkg = (packagesQuery.data ?? []).find((p) => p.id === selectedPkgId) ?? null;

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!workspaceId || !upName.trim() || !upVersion.trim() || !upFile || uploading) return;
    setUploading(true);
    try {
      await packagesApi.upload(
        workspaceId,
        {
          ecosystem: upEco,
          name: upName.trim(),
          version: upVersion.trim(),
          description: upDesc.trim() || undefined,
        },
        upFile,
      );
      setShowUpload(false);
      setUpName("");
      setUpVersion("1.0.0");
      setUpDesc("");
      setUpFile(null);
      await client.invalidateQueries({ queryKey: ["workspace-packages", workspaceId] });
      toast("Package version published", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Package upload failed", "error");
    } finally {
      setUploading(false);
    }
  }

  async function handleDeletePackage(pkgId: string) {
    if (!workspaceId) return;
    try {
      await packagesApi.deletePackage(workspaceId, pkgId);
      if (selectedPkgId === pkgId) setSelectedPkgId(null);
      await client.invalidateQueries({ queryKey: ["workspace-packages", workspaceId] });
      toast("Package deleted", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not delete package", "error");
    }
  }

  async function copySnippet(text: string) {
    if (await copyTextToClipboard(text)) {
      toast("Command copied", "success");
    }
  }

  const origin = window.location.origin;

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Package className="h-6 w-6 text-primary" aria-hidden="true" />
            Package &amp; Container Registry
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Built-in OCI / Docker v2, npm, Cargo sparse, PyPI, and generic package registry backed by Kanbrix object storage.
          </p>
        </div>
        {canEdit && (
          <Button type="button" size="sm" onClick={() => setShowUpload(true)} className="gap-1.5">
            <Plus className="h-4 w-4" aria-hidden="true" />
            Publish package
          </Button>
        )}
      </div>

      {/* Filter pills */}
      <fieldset
        aria-label="Filter packages by ecosystem"
        className="m-0 inline-flex flex-wrap gap-1 rounded-lg border border-border bg-secondary/40 p-0.5"
      >
        {(
          [
            { id: "all", label: "All ecosystems" },
            { id: "oci", label: "Docker / OCI" },
            { id: "npm", label: "npm" },
            { id: "cargo", label: "Cargo" },
            { id: "pypi", label: "PyPI" },
            { id: "generic", label: "Generic" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            aria-pressed={ecosystem === tab.id}
            onClick={() => setEcosystem(tab.id)}
            className="rounded-md px-3 py-1 text-xs font-medium text-muted-foreground aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-sm"
          >
            {tab.label}
          </button>
        ))}
      </fieldset>

      {/* Quick CLI Snippets */}
      <div className="grid gap-3 md:grid-cols-3">
        {[
          {
            title: "Generic upload (curl)",
            cmd: `curl -H "Authorization: Bearer $KANBRIX_PAT" --upload-file dist.tar.gz ${origin}/api/v1/packages/${workspaceSlug}/generic/my-pkg/1.0.0/dist.tar.gz`,
          },
          {
            title: "npm Registry",
            cmd: `npm config set @${workspaceSlug}:registry ${origin}/api/v1/packages/${workspaceSlug}/npm/`,
          },
          {
            title: "OCI / Docker Registry v2",
            cmd: `curl -I ${origin}/v2/`,
          },
        ].map((item) => (
          <div
            key={item.title}
            className="rounded-xl border border-border/75 bg-card p-3.5 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">{item.title}</span>
              <button
                type="button"
                onClick={() => void copySnippet(item.cmd)}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <Copy className="h-3 w-3" aria-hidden="true" />
                Copy
              </button>
            </div>
            <code className="block truncate rounded bg-secondary/40 px-2 py-1 font-mono text-[11px] text-muted-foreground">
              {item.cmd}
            </code>
          </div>
        ))}
      </div>

      {packagesQuery.isLoading ? (
        <ProjectSpinner size="md" message="Loading packages…" />
      ) : (packagesQuery.data?.length ?? 0) === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
          <Package className="mx-auto mb-3 h-10 w-10 text-muted-foreground" aria-hidden="true" />
          <h2 className="text-base font-semibold">No packages published yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            Publish a generic artifact, container manifest, npm package, or Cargo crate using the button above or your CLI with a Personal Access Token.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/75 bg-card">
            {(packagesQuery.data ?? []).map((pkg) => (
              <li
                key={pkg.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 hover:bg-secondary/30"
              >
                <button
                  type="button"
                  onClick={() => setSelectedPkgId(pkg.id)}
                  className="min-w-0 flex-1 text-left space-y-1"
                >
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-primary">
                      {pkg.ecosystem}
                    </span>
                    <span className="truncate text-sm font-semibold text-foreground">
                      {pkg.name}
                    </span>
                    {pkg.latest_version && (
                      <code className="text-xs text-muted-foreground">v{pkg.latest_version}</code>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {pkg.version_count} {pkg.version_count === 1 ? "version" : "versions"} ·{" "}
                    {pkg.total_downloads} downloads
                  </p>
                </button>
                {canManage && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => void handleDeletePackage(pkg.id)}
                    className="text-destructive hover:bg-destructive/10"
                    aria-label={`Delete package ${pkg.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                )}
              </li>
            ))}
          </ul>

          <div className="rounded-xl border border-border/75 bg-card p-4 space-y-3">
            {!selectedPkg ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                Select a package to inspect versions, SHA-256 digests, and download links.
              </p>
            ) : (
              <>
                <div className="border-b border-border/60 pb-2.5">
                  <h2 className="text-base font-semibold text-foreground">{selectedPkg.name}</h2>
                  {selectedPkg.description && (
                    <p className="text-xs text-muted-foreground">{selectedPkg.description}</p>
                  )}
                </div>
                {versionsQuery.isLoading ? (
                  <ProjectSpinner size="sm" message="Loading versions…" />
                ) : (
                  <ul className="divide-y divide-border/60">
                    {(versionsQuery.data ?? []).map((ver) => (
                      <li key={ver.id} className="space-y-1 py-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-foreground">
                            {ver.version} · {ver.filename}
                          </span>
                          <a
                            href={packagesApi.downloadUrl(workspaceId!, selectedPkg.id, ver.id)}
                            className="inline-flex items-center gap-1 rounded border border-input px-2 py-0.5 text-[11px] font-medium hover:bg-accent"
                          >
                            <Download className="h-3 w-3" aria-hidden="true" />
                            Download
                          </a>
                        </div>
                        <p className="truncate font-mono text-[10px] text-muted-foreground">
                          {ver.digest_sha256}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {formatSize(ver.size_bytes)} · {ver.download_count} downloads
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <Modal
        isOpen={showUpload}
        onClose={() => setShowUpload(false)}
        title="Publish package"
        description="Upload a binary, archive, or manifest directly to the Kanbrix registry."
      >
        <form onSubmit={(e) => void handleUpload(e)} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-medium text-foreground">
              <span>Ecosystem</span>
              <SelectBox
                fullWidth
                value={upEco}
                onChange={(e) => setUpEco(e.target.value as RegistryPackage["ecosystem"])}
              >
                <option value="generic">Generic</option>
                <option value="oci">Docker / OCI</option>
                <option value="npm">npm</option>
                <option value="cargo">Cargo</option>
                <option value="pypi">PyPI</option>
              </SelectBox>
            </label>
            <Input
              label="Version"
              placeholder="1.0.0"
              value={upVersion}
              onChange={(e) => setUpVersion(e.target.value)}
              required
            />
          </div>
          <Input
            label="Package name"
            placeholder="my-service-cli"
            value={upName}
            onChange={(e) => setUpName(e.target.value)}
            required
          />
          <Input
            label="Description (optional)"
            value={upDesc}
            onChange={(e) => setUpDesc(e.target.value)}
          />
          <label className="block space-y-1 text-xs font-medium text-foreground">
            <span>Package file (max 100 MiB)</span>
            <input
              type="file"
              onChange={(e) => setUpFile(e.target.files?.[0] ?? null)}
              required
              className="block w-full text-xs text-muted-foreground file:mr-3 file:rounded-md file:border file:border-input file:bg-secondary file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-foreground"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setShowUpload(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={uploading} disabled={!upFile} className="gap-1.5">
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Publish
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
