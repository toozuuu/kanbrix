import { ApiError, request } from "./client";

export interface GitRepository {
  id: string;
  workspace_id: string;
  workspace_slug: string;
  project_id: string;
  name: string;
  slug: string;
  description: string;
  default_branch: string;
  visibility: "private" | "workspace" | "public";
  mirror_url?: string | null;
  is_archived: boolean;
  size_bytes: number;
  clone_path: string;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface GitBranch {
  name: string;
  oid: string;
  is_default: boolean;
  committed_at: string;
  subject: string;
}

export interface GitTag {
  name: string;
  oid: string;
  created_at: string;
  subject: string;
}

export interface GitTreeEntry {
  name: string;
  path: string;
  kind: "tree" | "blob" | string;
  mode: string;
  oid: string;
  size?: number | null;
}

export interface GitBlob {
  path: string;
  git_ref: string;
  size: number;
  is_binary: boolean;
  truncated: boolean;
  content?: string | null;
}

export interface GitCommitSummary {
  oid: string;
  short_oid: string;
  author_name: string;
  author_email: string;
  authored_at: string;
  subject: string;
  signature_status?: "verified" | "invalid" | "unsigned" | string;
}

export interface GitCommitDetail extends GitCommitSummary {
  body: string;
  diff: string;
  diff_truncated: boolean;
}

export interface GitDiffFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
}

export interface GitDiffSummary {
  base_oid: string;
  head_oid: string;
  files: GitDiffFile[];
  diff: string;
  diff_truncated: boolean;
}

export interface BranchProtectionRule {
  id: string;
  repository_id: string;
  branch_pattern: string;
  require_pr: boolean;
  required_approvals: number;
  require_status_checks: boolean;
  block_force_push: boolean;
  block_deletion: boolean;
  created_at: string;
  updated_at: string;
}

export interface UserSshKey {
  id: string;
  title: string;
  key_type: string;
  fingerprint: string;
  last_used_at?: string | null;
  created_at: string;
}

export interface PullRequest {
  id: string;
  repository_id: string;
  number: number;
  title: string;
  body: string;
  state: "open" | "merged" | "closed";
  is_draft: boolean;
  source_branch: string;
  target_branch: string;
  head_sha: string;
  base_sha: string;
  merge_commit_sha?: string | null;
  merge_strategy?: string | null;
  author_id?: string | null;
  author_name?: string | null;
  merged_by?: string | null;
  merged_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PullRequestReview {
  id: string;
  pull_request_id: string;
  reviewer_id?: string | null;
  reviewer_name?: string | null;
  reviewer_label?: string | null;
  state: "approved" | "changes_requested" | "commented";
  body: string;
  commit_sha: string;
  created_at: string;
}

export interface PullRequestLineComment {
  id: string;
  pull_request_id: string;
  review_id?: string | null;
  path: string;
  side: "old" | "new";
  line: number;
  body: string;
  resolved_at?: string | null;
  author_id?: string | null;
  author_name?: string | null;
  created_at: string;
}

export interface LinkedIssueSummary {
  issue_id: string;
  identifier: string;
  title: string;
  auto_close: boolean;
}

export interface PullRequestDetail {
  pull_request: PullRequest;
  reviews: PullRequestReview[];
  comments: PullRequestLineComment[];
  linked_issues: LinkedIssueSummary[];
}

export interface PullRequestDiff {
  diff: GitDiffSummary;
  commits: GitCommitSummary[];
}

export interface CiRunner {
  id: string;
  workspace_id: string;
  name: string;
  token_prefix: string;
  labels: string[];
  status: "online" | "busy" | "offline";
  last_heartbeat_at?: string | null;
  created_at: string;
}

export interface CiWorkflowRun {
  id: string;
  repository_id: string;
  run_number: number;
  workflow_name: string;
  workflow_path: string;
  event: string;
  git_ref: string;
  commit_sha: string;
  status: "queued" | "in_progress" | "success" | "failure" | "cancelled";
  triggered_by?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  created_at: string;
}

export interface CiJob {
  id: string;
  run_id: string;
  name: string;
  required_labels: string[];
  runner_id?: string | null;
  status: "queued" | "in_progress" | "success" | "failure" | "cancelled";
  logs: string;
  exit_code?: number | null;
  started_at?: string | null;
  completed_at?: string | null;
  created_at: string;
}

export interface CiRunDetail {
  run: CiWorkflowRun;
  jobs: CiJob[];
}

export interface CiSecretSummary {
  id: string;
  repository_id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface AiFailureTriage {
  run_id: string;
  summary: string;
  suggestions: string[];
}

export interface RegistryPackage {
  id: string;
  workspace_id: string;
  project_id?: string | null;
  ecosystem: "oci" | "npm" | "cargo" | "pypi" | "generic";
  name: string;
  description: string;
  visibility: string;
  version_count: number;
  total_downloads: number;
  latest_version?: string | null;
  created_at: string;
  updated_at: string;
}

export interface RegistryPackageVersion {
  id: string;
  package_id: string;
  version: string;
  filename: string;
  content_type: string;
  digest_sha256: string;
  size_bytes: number;
  metadata: Record<string, unknown>;
  download_count: number;
  created_at: string;
}

export interface ScimTokenSummary {
  id: string;
  workspace_id: string;
  name: string;
  token_prefix: string;
  last_used_at?: string | null;
  created_at: string;
}

export const gitApi = {
  listRepositories: (projectId: string) =>
    request<GitRepository[]>(`/projects/${projectId}/repositories`),

  createRepository: (
    projectId: string,
    body: {
      name: string;
      slug?: string;
      description?: string;
      default_branch?: string;
      visibility?: "private" | "workspace" | "public";
      init_readme?: boolean;
    },
  ) =>
    request<GitRepository>(`/projects/${projectId}/repositories`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  updateRepository: (
    repoId: string,
    body: {
      name?: string;
      description?: string;
      default_branch?: string;
      visibility?: "private" | "workspace" | "public";
      is_archived?: boolean;
    },
  ) =>
    request<GitRepository>(`/repositories/${repoId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  deleteRepository: (repoId: string) =>
    request<void>(`/repositories/${repoId}`, { method: "DELETE" }),

  listBranches: (repoId: string) =>
    request<GitBranch[]>(`/repositories/${repoId}/branches`),

  listTags: (repoId: string) =>
    request<GitTag[]>(`/repositories/${repoId}/tags`),

  getTree: (repoId: string, gitRef: string, path = "") => {
    const params = new URLSearchParams({ ref: gitRef });
    if (path) params.set("path", path);
    return request<GitTreeEntry[]>(`/repositories/${repoId}/tree?${params.toString()}`);
  },

  getBlob: (repoId: string, gitRef: string, path: string) => {
    const params = new URLSearchParams({ ref: gitRef, path });
    return request<GitBlob>(`/repositories/${repoId}/blob?${params.toString()}`);
  },

  listCommits: (repoId: string, gitRef: string, path = "", limit = 30) => {
    const params = new URLSearchParams({ ref: gitRef, limit: String(limit) });
    if (path) params.set("path", path);
    return request<GitCommitSummary[]>(`/repositories/${repoId}/commits?${params.toString()}`);
  },

  getCommitDetail: (repoId: string, oid: string) =>
    request<GitCommitDetail>(`/repositories/${repoId}/commits/${encodeURIComponent(oid)}`),

  archiveUrl: (repoId: string, gitRef: string) =>
    `/api/v1/repositories/${repoId}/archive?ref=${encodeURIComponent(gitRef)}`,

  listBranchProtection: (repoId: string) =>
    request<BranchProtectionRule[]>(`/repositories/${repoId}/branch-protection`),

  upsertBranchProtection: (
    repoId: string,
    body: {
      branch_pattern: string;
      require_pr?: boolean;
      required_approvals?: number;
      require_status_checks?: boolean;
      block_force_push?: boolean;
      block_deletion?: boolean;
    },
  ) =>
    request<BranchProtectionRule>(`/repositories/${repoId}/branch-protection`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  deleteBranchProtection: (repoId: string, ruleId: string) =>
    request<void>(`/repositories/${repoId}/branch-protection/${ruleId}`, {
      method: "DELETE",
    }),

  // Phase 3: Pull Requests & Reviews
  listPullRequests: (repoId: string, state?: string) => {
    const query = state && state !== "all" ? `?state=${encodeURIComponent(state)}` : "";
    return request<PullRequest[]>(`/repositories/${repoId}/pulls${query}`);
  },

  createPullRequest: (
    repoId: string,
    body: {
      title: string;
      body?: string;
      source_branch: string;
      target_branch: string;
      is_draft?: boolean;
    },
  ) =>
    request<PullRequest>(`/repositories/${repoId}/pulls`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  getPullRequest: (repoId: string, prId: string) =>
    request<PullRequestDetail>(`/repositories/${repoId}/pulls/${prId}`),

  updatePullRequest: (
    repoId: string,
    prId: string,
    body: { title?: string; body?: string; state?: "open" | "closed"; is_draft?: boolean },
  ) =>
    request<PullRequest>(`/repositories/${repoId}/pulls/${prId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  getPullRequestDiff: (repoId: string, prId: string) =>
    request<PullRequestDiff>(`/repositories/${repoId}/pulls/${prId}/diff`),

  mergePullRequest: (
    repoId: string,
    prId: string,
    body: { strategy?: "merge" | "squash" | "rebase"; commit_message?: string },
  ) =>
    request<PullRequest>(`/repositories/${repoId}/pulls/${prId}/merge`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  createReview: (
    repoId: string,
    prId: string,
    body: { state: "approved" | "changes_requested" | "commented"; body?: string },
  ) =>
    request<PullRequestReview>(`/repositories/${repoId}/pulls/${prId}/reviews`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  createLineComment: (
    repoId: string,
    prId: string,
    body: { path: string; side?: "old" | "new"; line: number; body: string },
  ) =>
    request<PullRequestLineComment>(`/repositories/${repoId}/pulls/${prId}/comments`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  updateLineComment: (
    repoId: string,
    prId: string,
    commentId: string,
    body: { resolved?: boolean; body?: string },
  ) =>
    request<PullRequestLineComment>(`/repositories/${repoId}/pulls/${prId}/comments/${commentId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  deleteLineComment: (repoId: string, prId: string, commentId: string) =>
    request<void>(`/repositories/${repoId}/pulls/${prId}/comments/${commentId}`, {
      method: "DELETE",
    }),

  aiReviewPullRequest: (repoId: string, prId: string) =>
    request<PullRequestReview>(`/repositories/${repoId}/pulls/${prId}/ai-review`, {
      method: "POST",
    }),
};

export const actionsApi = {
  listRunners: (workspaceId: string) =>
    request<CiRunner[]>(`/workspaces/${workspaceId}/runners`),

  createRunner: (workspaceId: string, body: { name: string; labels?: string[] }) =>
    request<{ runner: CiRunner; token: string }>(`/workspaces/${workspaceId}/runners`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  deleteRunner: (workspaceId: string, runnerId: string) =>
    request<void>(`/workspaces/${workspaceId}/runners/${runnerId}`, { method: "DELETE" }),

  listRuns: (repoId: string) => request<CiWorkflowRun[]>(`/repositories/${repoId}/runs`),

  dispatchRun: (
    repoId: string,
    body: { workflow_name?: string; workflow_path?: string; git_ref?: string; job_names?: string[] },
  ) =>
    request<CiRunDetail>(`/repositories/${repoId}/runs`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  getRunDetail: (repoId: string, runId: string) =>
    request<CiRunDetail>(`/repositories/${repoId}/runs/${runId}`),

  cancelRun: (repoId: string, runId: string) =>
    request<CiWorkflowRun>(`/repositories/${repoId}/runs/${runId}/cancel`, { method: "POST" }),

  aiTriageRun: (repoId: string, runId: string) =>
    request<AiFailureTriage>(`/repositories/${repoId}/runs/${runId}/ai-triage`, { method: "POST" }),

  listSecrets: (repoId: string) => request<CiSecretSummary[]>(`/repositories/${repoId}/secrets`),

  upsertSecret: (repoId: string, body: { name: string; value: string }) =>
    request<CiSecretSummary>(`/repositories/${repoId}/secrets`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  deleteSecret: (repoId: string, secretId: string) =>
    request<void>(`/repositories/${repoId}/secrets/${secretId}`, { method: "DELETE" }),
};

export const packagesApi = {
  list: (workspaceId: string, ecosystem?: string) => {
    const query = ecosystem && ecosystem !== "all" ? `?ecosystem=${encodeURIComponent(ecosystem)}` : "";
    return request<RegistryPackage[]>(`/workspaces/${workspaceId}/packages${query}`);
  },

  listVersions: (workspaceId: string, packageId: string) =>
    request<RegistryPackageVersion[]>(`/workspaces/${workspaceId}/packages/${packageId}/versions`),

  upload: async (
    workspaceId: string,
    params: {
      ecosystem: RegistryPackage["ecosystem"];
      name: string;
      version: string;
      description?: string;
    },
    file: File,
  ): Promise<RegistryPackageVersion> => {
    const qs = new URLSearchParams({
      ecosystem: params.ecosystem,
      name: params.name,
      version: params.version,
    });
    if (params.description) qs.set("description", params.description);
    const form = new FormData();
    form.append("file", file);
    const response = await fetch(`/api/v1/workspaces/${workspaceId}/packages/upload?${qs.toString()}`, {
      method: "POST",
      body: form,
      credentials: "include",
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw new ApiError(
        response.status,
        payload?.error?.code || "UPLOAD_FAILED",
        payload?.error?.message || "Package upload failed",
      );
    }
    return response.json() as Promise<RegistryPackageVersion>;
  },

  downloadUrl: (workspaceId: string, packageId: string, versionId: string) =>
    `/api/v1/workspaces/${workspaceId}/packages/${packageId}/versions/${versionId}/download`,

  deletePackage: (workspaceId: string, packageId: string) =>
    request<void>(`/workspaces/${workspaceId}/packages/${packageId}`, { method: "DELETE" }),

  deleteVersion: (workspaceId: string, packageId: string, versionId: string) =>
    request<void>(`/workspaces/${workspaceId}/packages/${packageId}/versions/${versionId}`, {
      method: "DELETE",
    }),
};

export const federationApi = {
  listScimTokens: (workspaceId: string) =>
    request<ScimTokenSummary[]>(`/workspaces/${workspaceId}/scim-tokens`),

  createScimToken: (workspaceId: string, body: { name: string }) =>
    request<{ scim_token: ScimTokenSummary; token: string }>(
      `/workspaces/${workspaceId}/scim-tokens`,
      { method: "POST", body: JSON.stringify(body) },
    ),

  deleteScimToken: (workspaceId: string, tokenId: string) =>
    request<void>(`/workspaces/${workspaceId}/scim-tokens/${tokenId}`, { method: "DELETE" }),
};

export const sshKeysApi = {
  list: () => request<UserSshKey[]>("/auth/ssh-keys"),

  create: (body: { title: string; public_key: string }) =>
    request<UserSshKey>("/auth/ssh-keys", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  remove: (keyId: string) =>
    request<void>(`/auth/ssh-keys/${keyId}`, { method: "DELETE" }),
};
