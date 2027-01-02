export type Manifest =
  | { api: 1; id: "release-health"; kind: "widget"; version: 1 | 2; permissions: readonly ["releases.read"] }
  | { api: 1; id: "local-notify"; kind: "connector"; version: 1; permissions: readonly ["receiver.write"] };
export type PackageId = Manifest["id"];
export type Catalog = {
  catalog: Manifest[];
  installed: { slug: PackageId; manifest: Manifest; previous: Manifest | null; enabled: boolean }[];
};
export type Transport = (path: string, init: RequestInit) => Promise<unknown>;
export function inspect(raw: string, catalog: readonly Manifest[]): Readonly<Manifest>;
export function extensions(workspace: string, transport: Transport): {
  list(): Promise<Catalog>;
  install(raw: string): Promise<true>;
  change(slug: PackageId, action: "enable" | "disable" | "rollback" | "uninstall"): Promise<true>;
  releaseHealth(): Promise<{ unreleased: number; overdue?: number }>;
  notify(message: string, operationId: string): Promise<{ local_receipt: string }>;
};
