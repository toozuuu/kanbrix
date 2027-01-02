# Kanbrix API Reference

All Kanbrix REST API endpoints are versioned under `/api/v1` (with protocol endpoints for Git Smart HTTP at `/git/...`, OCI Container Registry at `/v2/...`, ActivityPub/ForgeFed at `/ap/...`, WebFinger at `/.well-known/webfinger`, and Prometheus metrics at `/metrics`).
The API accepts and returns JSON with standard HTTP status codes. An interactive OpenAPI specification is served at `/swagger-ui/` (`/api/v1/openapi.json`).

## Authentication & Sessions

Session authentication is cookie-based using `kanbrix_session` (the legacy `rusttrack_session` cookie is still accepted) with `HttpOnly`, `SameSite=Lax`, and `Secure` (in production).

### POST /api/v1/auth/register
Creates a new user account and sets session cookie.

**Request Body:**
```json
{
  "name": "Alex Mercer",
  "email": "alex@example.com",
  "password": "SecurePassword123!"
}
```

**Response (201 Created):**
```json
{
  "user": {
    "id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
    "name": "Alex Mercer",
    "email": "alex@example.com",
    "avatar_url": null,
    "created_at": "2026-11-23T12:00:00Z"
  }
}
```

### POST /api/v1/auth/login
Authenticates a user and sets session cookie.

**Request Body:**
```json
{
  "email": "alex@example.com",
  "password": "SecurePassword123!"
}
```

### POST /api/v1/auth/logout
Revokes the current session and clears the session cookie. For OIDC/Keycloak sessions with `OIDC_SINGLE_LOGOUT=true`, returns `200 OK` with `{ "redirect_url": "..." }` pointing to the provider's `end_session_endpoint`; local password sessions return `204 No Content`.

### OIDC SSO (Keycloak / Generic OIDC)
- `GET /api/v1/auth/oidc/config` — Returns `{ enabled, provider_name, local_login_enabled }`.
- `GET /api/v1/auth/oidc/start` — Initiates Authorization Code + PKCE (`S256`) sign-in.
- `GET /api/v1/auth/oidc/callback` — Exchanges code, verifies ID token JWKS/nonce/issuer, optionally syncs workspace role (`OIDC_ROLE_SYNC_WORKSPACE_SLUG`), and starts a session.

### GET /api/v1/auth/me
Returns current authenticated user details.

### SSH Public Keys (v1.3.0)
- `GET /api/v1/auth/ssh-keys` — Lists the authenticated user's SSH public keys (`id`, `title`, `key_type`, `fingerprint`, `created_at`).
- `POST /api/v1/auth/ssh-keys` — Registers a validated `ssh-ed25519`, `ssh-rsa`, or `ecdsa-sha2-*` public key (`{ "title": "Work laptop", "public_key": "ssh-ed25519 ..." }`) and computes its unique SHA-256 fingerprint.
- `DELETE /api/v1/auth/ssh-keys/{key_id}` — Removes an SSH key owned by the authenticated user.

### OAuth 2.1 + DCR (Remote MCP)
- `GET /.well-known/oauth-authorization-server` — RFC 8414 OAuth authorization server metadata.
- `POST /api/v1/oauth/register` — RFC 7591 Dynamic Client Registration for MCP clients.
- `GET /api/v1/oauth/authorize/info` & `POST /api/v1/oauth/authorize/approve` — Consent flow used by `/oauth/authorize` (PKCE `S256`).
- `POST /api/v1/oauth/token` — Exchanges `authorization_code` or rotates `refresh_token` for scoped `kbx_oat_...` / `kbx_ort_...` tokens (`kanbrix.read`, `kanbrix.write`).
- `POST /api/v1/oauth/revoke` — RFC 7009 token revocation.
- `GET /api/v1/oauth/token-info` — Token introspection for the MCP connector.
- `GET /api/v1/auth/oauth/apps` & `DELETE /api/v1/auth/oauth/apps/{client_id}` — List and disconnect authorized AI apps for the signed-in user.

---

## Workspaces

### GET /api/v1/workspaces
Lists all workspaces the authenticated user belongs to.

### POST /api/v1/workspaces
Creates a new workspace with the current user as `Owner`.

**Request Body:**
```json
{
  "name": "Acme Corp",
  "slug": "acme"
}
```

### GET /api/v1/workspaces/{workspace_id}
Returns workspace details if the user is a member.

### PATCH /api/v1/workspaces/{workspace_id}
Updates workspace name or settings (Owner or Admin role required).

### GET /api/v1/workspaces/{workspace_id}/members
Lists all members and their roles (`Owner`, `Admin`, `Member`, `Viewer`).

### POST /api/v1/workspaces/{workspace_id}/invitations
Invites a new member by email (Owner or Admin role required).

### Organization Teams (v1.3.0)
- `GET/POST /api/v1/workspaces/{workspace_id}/teams` — Lists or creates workspace teams (`name`, `slug`, `description`, `permission`: `read` | `write` | `admin`).
- `PATCH/DELETE /api/v1/workspaces/{workspace_id}/teams/{team_id}` — Updates or deletes a team (Admin/Owner).
- `GET/POST /api/v1/workspaces/{workspace_id}/teams/{team_id}/members` — Lists or adds workspace members to a team.
- `DELETE /api/v1/workspaces/{workspace_id}/teams/{team_id}/members/{member_id}` — Removes a member from a team.

### External Importers & Full Sample Project (v1.3.0)
- `POST /api/v1/workspaces/{workspace_id}/sync/preview` — Previews issues and metadata from **Jira**, **GitHub**, **Linear**, or **Forgejo / Gitea** (including Codeberg) before importing.
- `POST /api/v1/workspaces/{workspace_id}/sync/import` — Imports projects, issues, labels, and milestones from Jira, GitHub, Linear, or Forgejo/Gitea.
- `POST /api/v1/workspaces/{workspace_id}/sync/seed-demo` — Seeds a comprehensive sample project (`Kanbrix Forge+ Demo`) spanning enriched issues, sprints, Bug Triage board, saved filters, SLA policies, Public Roadmap, Docs with Mermaid diagrams, milestones, releases + SHA-256 binary asset, components, intake form, team, live bare Git repo with branches/tag, Pull Request with reviews & inline comment, CI runner + workflow runs + secret, OCI/npm/generic packages, and ForgeFed outbox.

### Renumber to Jira IDs
- `GET /api/v1/workspaces/{workspace_id}/projects/{project}/renumber` — Previews the imported issues that would get their Jira number (`project_key`, `plan_id`, `moves`, `conflicts`). Writes nothing. Owner or Admin with the manage integrations permission.
- `POST /api/v1/workspaces/{workspace_id}/projects/{project}/renumber` — Carries out the moves of a preview; body `{"plan_id": "..."}`. Returns 409 and writes nothing if the list of moves would be different by now.

---

## Projects

### GET /api/v1/workspaces/{workspace_id}/projects
Lists active projects in the workspace.

### POST /api/v1/workspaces/{workspace_id}/projects
Creates a new project and initializes default issue workflow statuses.

**Request Body:**
```json
{
  "name": "Customer Portal",
  "project_key": "CP",
  "description": "Next-generation customer self-service portal"
}
```

### GET /api/v1/projects/{project_id}
Fetches project details, statuses, and sprint summaries.

---

## Issues

### GET /api/v1/projects/{project_id}/issues
Fetches issues for a project with optional filters (`board_id`, `status_id`, `assignee_id`, `type`, `priority`, `sprint_id`, `active_sprint`, `exclude_completed_sprints`, `flagged`, `search`). `active_sprint=true` returns the issues of every running sprint; `exclude_completed_sprints=true` leaves out issues in completed ones.

### POST /api/v1/projects/{project_id}/issues
Creates a new issue. Atomically generates an issue number (e.g. `CP-1`). Supports `board_id`, multiple assignees via `assignee_ids`, `release_id`, `flagged`, and `flag_reason`.

**Request Body:**
```json
{
  "title": "Implement OAuth2 login with GitHub",
  "description": "Allow developers to sign in using GitHub credentials.",
  "type": "Story",
  "priority": "High",
  "status_id": "...",
  "board_id": null,
  "assignee_ids": [],
  "sprint_id": null,
  "due_date": "2026-12-01T00:00:00Z"
}
```

### GET /api/v1/issues/{issue_id}
Fetches detailed issue information, comments, and activity timeline.

### PATCH /api/v1/issues/{issue_id}
Updates issue properties (title, description, status, board, position, priority, `assignee_ids`, sprint, release, `flagged`, `flag_reason`).

### PATCH /api/v1/projects/{project_id}/issues/bulk
Bulk-updates selected issues (`status_id`, `priority`, `assignee_id`, `assignee_ids`, `board_id`, `sprint_id`, `release_id`, or `archive`).

### POST /api/v1/issues/{issue_id}/reorder
Reorders issue on Kanban board by updating `status_id` and float `position`.

### DELETE /api/v1/issues/{issue_id}
Archives an issue (workspace **Owner** only).

### DELETE /api/v1/issues/{issue_id}/subtasks/{subtask_id}
Detaches a subtask from its parent issue (`parent_issue_id = NULL`).

---

## Project Docs

### POST /api/v1/projects/{project_id}/docs/{doc_id}/move
Moves a documentation page and its version history to another active project in the same workspace (`{ "target_project_id": "..." }`).

---

## System Status, Metrics & Backups

### GET /health, GET /ready & GET /metrics
- `GET /health` — Lightweight liveness check (`{ "status": "ok", "service": "kanbrix-api" }`).
- `GET /ready` — Database readiness check (`SELECT 1`).
- `GET /metrics` — Prometheus text exposition format metrics (HTTP request counters, DB pool status, active connections).

### GET /api/v1/system/status (v1.3.0)
Returns live system health (API uptime, PostgreSQL latency/pool connections, Redis status, storage backend, and instance metadata) for the **Settings → System** status view.

### POST /api/v1/system/backups/{id}/upload-cloud
Uploads a ready instance backup archive to the configured Google Drive or Microsoft OneDrive destination (instance backup admin only).

---

## Comments

### GET /api/v1/issues/{issue_id}/comments
Lists comments in chronological order.

### POST /api/v1/issues/{issue_id}/comments
Adds a comment to an issue.

### PATCH /api/v1/issues/{issue_id}/comments/{comment_id}
Updates an existing comment's body (comment author with edit access only) and notifies any newly added `@mentions`.

### DELETE /api/v1/issues/{issue_id}/comments/{comment_id}
Permanently deletes a comment (comment author or workspace `Admin`/`Owner`). Returns `204 No Content`.

---

## Sprints

### GET /api/v1/projects/{project_id}/sprints
Lists project sprints.

### POST /api/v1/projects/{project_id}/sprints
Creates a sprint (`planned`, `active`, `completed`).

### POST /api/v1/sprints/{sprint_id}/start
Starts a planned sprint.

### POST /api/v1/sprints/{sprint_id}/complete
Completes an active sprint and moves unfinished issues to the backlog or next sprint.

---

## Project Boards, Quick Filters & Releases

### GET/POST /api/v1/projects/{project_id}/boards
Lists or creates project boards (`name`, `filter_params`, `is_default`).

### PATCH/DELETE /api/v1/projects/{project_id}/boards/{board_id}
Updates or deletes a project board.

### GET/POST /api/v1/projects/{project_id}/filters
Lists or creates saved custom quick filters for a project.

### PATCH/DELETE /api/v1/projects/{project_id}/filters/{filter_id}
Updates or deletes a saved custom quick filter.

### GET/POST /api/v1/projects/{project_id}/releases
Lists or creates version releases for a project.

### PATCH/DELETE /api/v1/projects/{project_id}/releases/{release_id}
Updates release metadata/status (`unreleased`, `released`, `archived`) or deletes a release.

### GET /api/v1/projects/{project_id}/releases/{release_id}/notes
Generates Markdown release notes for all non-archived issues assigned to the release.

### Release Binary Assets (v1.3.0)
- `GET/POST /api/v1/projects/{project_id}/releases/{release_id}/assets` — Lists or uploads binary release artifacts (multipart upload up to 100 MiB; automatically computes SHA-256 checksums and stores via the configured Local/S3 storage backend).
- `GET/DELETE /api/v1/projects/{project_id}/releases/{release_id}/assets/{asset_id}` — Streams a binary release asset (incrementing `download_count`) or deletes it.

### Project Milestones (v1.3.0)
- `GET/POST /api/v1/projects/{project_id}/milestones` — Lists or creates project milestones (`title`, `description`, `due_date`, `state`: `open` | `closed`) with live open/closed issue progress counts.
- `PATCH/DELETE /api/v1/projects/{project_id}/milestones/{milestone_id}` — Updates or deletes a milestone. Issues can reference a milestone via `milestone_id`.

---

## Built-in AI Bot

### GET/PUT /api/v1/workspaces/{workspace_id}/ai-bot
Reads or updates workspace AI Bot settings (`provider`: `openai` | `grok` | `openrouter` | `custom`, `bot_name`, `bot_handle`, `api_base_url`, `model`, `api_key`, `system_prompt`, `auto_reply_mentions`). Admin/Owner only; API keys are stored server-side and never returned.

### POST /api/v1/workspaces/{workspace_id}/ai-bot/test
Verifies the configured provider, model, and API key with a test chat completion (Admin/Owner only).

### GET /api/v1/workspaces/{workspace_id}/ai-bot/status
Returns public bot availability (`enabled`, `bot_name`, `bot_handle`, `provider`, `model`, `auto_reply_mentions`) for workspace members.

### POST /api/v1/workspaces/{workspace_id}/ai-bot/issues/{issue_id}/assist
Runs an AI Bot action (`summarize`, `triage`, `suggest_reply`, `break_down`, or `ask`) against a ticket's context and optionally posts the response as a comment (`post_comment: true`).

### POST /api/v1/workspaces/{workspace_id}/ai-bot/draft-release-notes
Drafts customer-friendly Markdown release notes from selected `issue_ids` in a project (`project_id`, optional `release_name`, `issue_ids`).

---

## Public Roadmap & Feature Voting

### GET/PATCH /api/v1/projects/{project_id}/roadmap
Reads or updates public roadmap settings (`roadmap_enabled`, `roadmap_slug`, `roadmap_title`, `roadmap_description`; Admin/Owner only for updates).

### Public Roadmap Endpoints (Unauthenticated)
- `GET /api/v1/public/roadmap/{slug}` — Fetches non-archived project items grouped for the public roadmap with vote counts and optional `intake_form_slug`.
- `POST /api/v1/public/roadmap/{slug}/issues/{issue_id}/vote` — Toggles a deduplicated upvote (`voter_key`) on a roadmap item.

---

## SLA Policies, Recurring Issues, Portfolio, Audit Export & Inbound Email

- `GET/PUT /api/v1/projects/{project_id}/sla` & `GET /api/v1/projects/{project_id}/sla/summary` — Manage per-priority SLA targets and query live compliance/breach metrics.
- `GET/POST /api/v1/projects/{project_id}/recurring`, `PATCH/DELETE .../recurring/{rule_id}`, `POST .../recurring/{rule_id}/run` — Manage and trigger recurring scheduled issues (`daily`, `weekly`, `monthly`).
- `GET/POST /api/v1/projects/{project_id}/members` & `DELETE .../members/{user_id}` — Manage explicit project members for private projects.
- `GET/PATCH /api/v1/projects/{project_id}/inbound-email` & `POST /api/v1/public/inbound-email/{token}` — Configure and receive inbound emails to create tickets or append replies by issue key.
- `GET /api/v1/workspaces/{workspace_id}/portfolio` — Cross-project executive overview (project health, overdue counts, workload, releases).
- `GET /api/v1/workspaces/{workspace_id}/activity/export?format=csv|json` — Export workspace audit logs (Admin/Owner only).

---

## Project Docs, Public Sharing & Inline Comments

### GET/POST /api/v1/projects/{project_id}/docs
Lists or creates project documentation pages (returns `share_enabled`, `share_token`, `share_access`, and author metadata).

### PATCH/DELETE /api/v1/projects/{project_id}/docs/{doc_id}
Updates a doc (recording a new snapshot in `project_doc_versions`) or deletes it.

### GET /api/v1/projects/{project_id}/docs/{doc_id}/versions
Lists all saved document revisions, including both registered workspace member edits and external guest edits.

### POST /api/v1/projects/{project_id}/docs/{doc_id}/versions/{version_id}/restore
Restores a previous document revision and appends a new version entry.

### PATCH /api/v1/projects/{project_id}/docs/{doc_id}/share
Manages public link settings (`share_enabled`: boolean, `share_access`: `"view"` | `"comment"` | `"edit"`, `regenerate_token`: boolean).

### GET/POST /api/v1/projects/{project_id}/docs/{doc_id}/comments
Lists or creates inline/highlighted section comments (`body`, optional `quote`).

### PATCH/DELETE /api/v1/projects/{project_id}/docs/{doc_id}/comments/{comment_id}
Resolves/reopens a comment (`resolved`), edits own comment text, or deletes a comment.

### Public Shared Doc Endpoints (Unauthenticated)
- `GET /api/v1/public/docs/{token}` — Fetches a publicly shared doc, its comments, and its revision history list.
- `PATCH /api/v1/public/docs/{token}` — Updates title/content when `share_access = "edit"` (requires `author_name`) and automatically records a version snapshot in `project_doc_versions`.
- `POST /api/v1/public/docs/{token}/comments` — Posts a general or highlighted-section (`quote`) comment when `share_access` is `"comment"` or `"edit"` (requires `author_name`).

---

## Native Git Hosting & Code Browser (v1.3.0)

### Repository Management & Browsing
- `GET/POST /api/v1/projects/{project_id}/repositories` — Lists or creates bare Git repositories scoped to a project (optionally initialized with a default `README.md` commit).
- `GET/PATCH/DELETE /api/v1/repositories/{repo_id}` — Fetches, updates (`description`, `default_branch`, `visibility`), or deletes a repository and its on-disk bare Git directory.
- `GET /api/v1/repositories/{repo_id}/branches` & `GET /api/v1/repositories/{repo_id}/tags` — Lists branches (with HEAD commit SHA) and tags.
- `GET /api/v1/repositories/{repo_id}/tree?ref=<ref>&path=<dir>` — Lists files and subdirectories for a ref/path.
- `GET /api/v1/repositories/{repo_id}/blob?ref=<ref>&path=<file>` — Fetches UTF-8 file contents (up to 1 MiB, binary-safe detection).
- `GET /api/v1/repositories/{repo_id}/commits?ref=<ref>&limit=<n>` — Lists commits with verified GPG/SSH signature badges (`signature_status`).
- `GET /api/v1/repositories/{repo_id}/commits/{oid}` — Fetches commit metadata, signature verification status, and unified diff.
- `GET /api/v1/repositories/{repo_id}/archive?ref=<ref>` — Downloads a `.tar.gz` source archive of a branch, tag, or commit.

### Branch Protection Rules
- `GET/POST /api/v1/repositories/{repo_id}/branch-protection` — Lists or upserts branch protection patterns (`pattern`, `require_pr`, `block_force_push`, `block_deletion`, `required_approvals`).
- `DELETE /api/v1/repositories/{repo_id}/branch-protection/{rule_id}` — Deletes a branch protection rule.

### Git Smart HTTP v1 Transport
Standard `git clone`, `git fetch`, and `git push` work over HTTPS/HTTP using HTTP Basic auth with a Kanbrix email + Personal Access Token (`kbx_pat_...`):
- `GET /git/{workspace_slug}/{repo_slug}.git/info/refs?service=git-upload-pack|git-receive-pack`
- `POST /git/{workspace_slug}/{repo_slug}.git/git-upload-pack`
- `POST /git/{workspace_slug}/{repo_slug}.git/git-receive-pack` (up to 250 MiB pack payload; enforces branch protection rules and auto-triggers Kanbrix Actions & issue linking)

---

## Pull Requests & AI Code Reviewer (v1.3.0)

- `GET/POST /api/v1/repositories/{repo_id}/pulls` — Lists or opens Pull Requests (`title`, `description`, `source_branch`, `target_branch`, `is_draft`, `linked_issue_ids`). Auto-parses `Fixes KEY-123` / `Closes KEY-123` references.
- `GET/PATCH /api/v1/repositories/{repo_id}/pulls/{pr_id}` — Reads full PR detail (commits, reviews, inline comments, linked issues) or updates title/description/state.
- `GET /api/v1/repositories/{repo_id}/pulls/{pr_id}/diff` — Returns the live unified diff (`base...head`) between target and source branches.
- `POST /api/v1/repositories/{repo_id}/pulls/{pr_id}/merge` — Merges a PR with `merge`, `squash`, or `rebase` strategy, enforces required approvals from branch protection, and auto-transitions linked Kanbrix issues to Done.
- `POST /api/v1/repositories/{repo_id}/pulls/{pr_id}/reviews` — Submits a PR review (`approve`, `request_changes`, `comment`).
- `POST /api/v1/repositories/{repo_id}/pulls/{pr_id}/comments` & `PATCH/DELETE .../comments/{comment_id}` — Creates, edits, resolves, or deletes inline diff comments (`file_path`, `line_number`, `body`).
- `POST /api/v1/repositories/{repo_id}/pulls/{pr_id}/ai-review` — Runs the workspace's configured AI Bot against the PR diff to produce structured security, correctness, and maintainability review feedback.

---

## Kanbrix Actions CI/CD & Self-Hosted Runners (v1.3.0)

### Workspace Runners
- `GET/POST /api/v1/workspaces/{workspace_id}/runners` — Lists or registers self-hosted CI runners (returns a one-time `kbx_run_...` runner token; SHA-256 hash stored server-side).
- `DELETE /api/v1/workspaces/{workspace_id}/runners/{runner_id}` — Revokes and removes a runner.

### Workflow Runs, Commit Statuses & Secrets
- `GET/POST /api/v1/repositories/{repo_id}/runs` — Lists workflow runs or manually dispatches a workflow run (`workflow_name`, `workflow_path`, `git_ref`, `job_names`).
- `GET /api/v1/repositories/{repo_id}/runs/{run_id}` — Fetches run metadata and per-job logs, exit codes, and timestamps.
- `POST /api/v1/repositories/{repo_id}/runs/{run_id}/cancel` — Cancels a queued or running workflow.
- `POST /api/v1/repositories/{repo_id}/runs/{run_id}/ai-triage` — Analyzes failed job logs with the workspace AI Bot and suggests root-cause fixes.
- `GET/POST /api/v1/repositories/{repo_id}/statuses/{sha}` — Lists or upserts commit statuses (`context`, `state`: `pending` | `success` | `failure` | `error`, `description`, `target_url`).
- `GET/POST /api/v1/repositories/{repo_id}/secrets` & `DELETE /api/v1/repositories/{repo_id}/secrets/{secret_id}` — Manages write-only repository CI secrets (AES-256-GCM encrypted at rest; values are never returned).

### Runner Polling Protocol (`Authorization: Bearer kbx_run_...`)
- `POST /api/v1/runners/heartbeat` — Reports runner online status and labels.
- `POST /api/v1/runners/poll` — Atomically claims the next matching queued job (`FOR UPDATE SKIP LOCKED`) and injects decrypted repository secrets.
- `POST /api/v1/runners/jobs/{job_id}/complete` — Uploads job execution logs, exit code, and final status (`success`, `failure`, `cancelled`).

---

## Package & OCI Container Registry (v1.3.0)

### Workspace Registry Management
- `GET /api/v1/workspaces/{workspace_id}/packages?ecosystem=<oci|npm|cargo|pypi|generic>&project_id=<uuid>` — Lists packages with version counts and download totals.
- `POST /api/v1/workspaces/{workspace_id}/packages/upload` — Multipart upload (up to 100 MiB) for any supported ecosystem; computes SHA-256 digest and stores via Local/S3 storage.
- `GET /api/v1/workspaces/{workspace_id}/packages/{package_id}/versions` — Lists versions, digests, sizes, and download counts.
- `GET /api/v1/workspaces/{workspace_id}/packages/{package_id}/versions/{version_id}/download` — Streams a package artifact and increments `download_count`.
- `DELETE /api/v1/workspaces/{workspace_id}/packages/{package_id}` & `DELETE .../versions/{version_id}` — Deletes a package or specific version.

### Native Ecosystem & OCI Protocol Endpoints
- `GET /v2` & `GET /v2/` — OCI Distribution Spec v2 ping/challenge (`Docker-Distribution-Api-Version: registry/2.0`).
- `PUT/GET /v2/{workspace_slug}/{name}/manifests/{reference}` — Pushes or fetches OCI container image manifests (authenticated via PAT).
- `PUT/GET /api/v1/packages/{workspace_slug}/generic/{name}/{version}/{filename}` — Generic artifact upload and download.
- `GET /api/v1/packages/{workspace_slug}/npm/{name}` — npm package registry metadata document.
- `GET /api/v1/packages/{workspace_slug}/cargo/config.json` & `GET /api/v1/packages/{workspace_slug}/cargo/index/{crate_name}` — Cargo sparse registry protocol endpoints.

---

## ForgeFed Federation & Enterprise SCIM 2.0 (v1.3.0)

### ForgeFed / ActivityPub & WebFinger
- `GET /.well-known/webfinger?resource=acct:{workspace}.{repo}@{host}` — Discovers public federated repositories (`application/jrd+json`).
- `GET /ap/repos/{workspace_slug}/{repo_slug}` — Returns the ForgeFed `Repository` ActivityPub actor (`application/activity+json`).
- `POST /ap/repos/{workspace_slug}/{repo_slug}/inbox` — Accepts incoming federated ActivityPub activities (e.g., `Follow`, `Create`) into `federation_inbox_events`.
- `GET /ap/repos/{workspace_slug}/{repo_slug}/outbox` — Serves the repository's `OrderedCollection` of recent commits, PRs, and release events.

### Enterprise SCIM 2.0 Directory Sync
- `GET/POST /api/v1/workspaces/{workspace_id}/scim-tokens` & `DELETE /api/v1/workspaces/{workspace_id}/scim-tokens/{token_id}` — Manages workspace-scoped SCIM Bearer tokens (`kbx_scim_...`, Admin/Owner only).
- `GET/POST /api/v1/scim/v2/Users` — RFC 7644 SCIM 2.0 user listing and automatic provisioning/membership sync authenticated with `Authorization: Bearer kbx_scim_...` (compatible with Okta, Microsoft Entra ID, and Keycloak).

---

## Service Desk, Customer Portal, ITIL & CMDB Assets (v1.5.0)

### Customer Organizations & Workspace Assets/CMDB
- `GET/POST /api/v1/workspaces/{workspace_id}/customer-orgs` & `PATCH/DELETE .../customer-orgs/{org_id}` — Manages customer organizations (`name`, `domains`, `sla_tier`, `notes`) with automatic email-domain matching for inbound emails and portal users.
- `GET/POST /api/v1/workspaces/{workspace_id}/asset-schemas` & `DELETE .../asset-schemas/{schema_id}` — Defines CMDB object schemas (`name`, `icon`, `description`, `attributes_schema`).
- `GET/POST /api/v1/workspaces/{workspace_id}/assets` & `PATCH/DELETE .../assets/{asset_id}` — Manages CMDB inventory items (`schema_id`, `asset_key`, `name`, `status`, `attributes`).
- `GET/POST /api/v1/workspaces/{workspace_id}/asset-relations` & `DELETE .../asset-relations/{relation_id}` — Links asset dependency graphs (`depends_on`, `hosted_on`, `connects_to`, `owned_by`).
- `GET/POST /api/v1/projects/{project_id}/issues/{issue_id}/assets` & `DELETE .../assets/{asset_id}` — Links CMDB assets directly to incidents and change requests.

### Portal Configuration, Request Types, Queues, Canned Responses & SLAs
- `GET/PUT /api/v1/projects/{project_id}/portal` — Configures the branded Help Center (`slug`, `title`, `welcome_message`, `accent_color`, `enabled`, `allow_signup`, `kb_enabled`, `virtual_agent_enabled`).
- `PUT /api/v1/projects/{project_id}/statuses/{status_id}/customer-label` — Sets a customer-facing label for a workflow status on the portal.
- `GET/POST /api/v1/projects/{project_id}/request-types` & `PATCH/DELETE .../request-types/{rt_id}` — Manages request categories and conditional (`show_when`) dynamic form schemas.
- `GET/POST /api/v1/projects/{project_id}/queues`, `DELETE .../queues/{queue_id}`, and `GET .../queue-issues` — Manages service desk queues (`manual`, `round_robin`, `least_loaded` auto-assignment) and built-in presets (`all`, `unassigned`, `mine`, `urgent`, `waiting_customer`).
- `GET/POST /api/v1/projects/{project_id}/canned-responses` & `DELETE .../canned-responses/{resp_id}` — Manages reusable agent reply templates and shortcuts.
- `GET/POST /api/v1/projects/{project_id}/sla-calendars` & `DELETE .../sla-calendars/{cal_id}` — Manages business-hours SLA calendars.
- `GET/POST /api/v1/projects/{project_id}/sla-rules`, `DELETE .../sla-rules/{rule_id}`, `GET .../sla-engine/evaluate`, and `POST .../issues/{issue_id}/sla-pause` — Condition-based SLA rules with business-hour calculation and pause/resume tracking.
- `POST /api/v1/projects/{project_id}/issues/{issue_id}/csat`, `GET .../csat/summary`, and `GET .../kb-analytics` — Generates CSAT survey links and retrieves CSAT / KB deflection metrics.

### Approvals, Change Management, Alerts, On-Call, Statuspage & Problems
- `GET /api/v1/projects/{project_id}/approvals`, `GET/POST .../issues/{issue_id}/approvals`, and `POST .../approvals/{approval_id}/decide` — Multi-approver workflow gates (`approved` / `declined`).
- `GET /api/v1/projects/{project_id}/changes`, `PUT .../issues/{issue_id}/change`, `GET .../issues/{issue_id}/deployment-gate`, and `GET/POST/DELETE .../change-freezes` — Change risk/CAB tracking, freeze & maintenance windows, and CI/CD deployment gates.
- `GET/POST/DELETE /api/v1/projects/{project_id}/alert-integrations`, `GET .../alerts`, and `POST .../alerts/{alert_id}/ack|resolve` — Alert ingestion webhook setup (Prometheus, Grafana, Datadog, CloudWatch, generic) with deduplication.
- `GET/POST/DELETE /api/v1/projects/{project_id}/oncall-schedules` — On-call rotation schedules and active responder lookup.
- `GET/POST/PATCH/DELETE /api/v1/projects/{project_id}/statuspage/components` & `GET/POST .../issues/{issue_id}/incident-updates` — Public Statuspage components and incident timeline / post-incident review updates.
- `GET /api/v1/projects/{project_id}/problems`, `PUT .../issues/{issue_id}/problem`, `POST .../problems/{problem_issue_id}/incidents`, and `POST .../problems/{problem_issue_id}/resolve-all` — Problem records (root cause, workaround, known error) and bulk resolution of linked incidents.

### Public Customer Portal, CSAT, Statuspage & Alert Webhooks
- `GET /api/v1/portal/{slug}` — Public portal metadata and request types.
- `POST /api/v1/portal/{slug}/auth/register|login|logout` & `GET /api/v1/portal/{slug}/me` — Argon2id customer account registration, Bearer token sessions, and profile lookup.
- `GET/POST /api/v1/portal/{slug}/requests` — Lists signed-in customer (or org) requests or submits a new request (returning a 10-minute `upload_token` for anonymous attachment uploads).
- `GET/PATCH /api/v1/portal/{slug}/requests/{issue_id}` — Fetches request detail (including `is_assigned`, `can_edit`, `edit_lock_reason`, attachments, and non-internal comments) or edits `title`/`description` for the signed-in reporter (locked automatically once assigned to a developer or in `InProgress`/`InReview`/`Done`).
- `POST /api/v1/portal/{slug}/requests/{issue_id}/comments` & `PATCH .../comments/{comment_id}` — Posts customer replies (auto-resuming paused SLAs) or edits the customer's own replies.
- `POST /api/v1/portal/{slug}/requests/{issue_id}/reopen` — Reopens a resolved (`Done`) request.
- `POST /api/v1/portal/{slug}/requests/{issue_id}/attachments`, `GET .../attachments/{attachment_id}`, and `DELETE .../attachments/{attachment_id}` — Uploads (up to 100 MiB), streams/downloads, or removes attachments (removal follows the same edit-lock rules).
- `GET /api/v1/portal/{slug}/kb/suggest`, `POST /api/v1/portal/{slug}/kb/deflect`, and `POST /api/v1/portal/{slug}/virtual-agent/ask` — Knowledge Base article suggestions, deflection tracking, and Virtual Support Assistant.
- `GET/POST /api/v1/public/csat/{token}` — Public 1–5 star CSAT survey view and submission.
- `GET /api/v1/public/status/{slug}` — Public Statuspage components and incident updates.
- `POST /api/v1/public/alerts/{token}` — Public webhook receiver for monitoring alert ingestion and deduplication.

### Automatic CI v1

Workspace owners and admins can open **Code → Actions → Runs → Automatic CI**. Before enabling it, provision a disposable runner labeled `isolated-ci` with no deployment credentials or access to protected secrets. Labels select runners and provide no process isolation. Configure your runner to handle the fixed `build-and-test` job. This workflow does not read commands from a pushed branch.

Read settings with `GET /api/v1/repositories/{repo_id}/automatic-ci`. Save the full object with `PUT` at the same URL. Example for the first save follows.

```json
{
  "enabled": true,
  "on_push": true,
  "on_pr": true,
  "branch_pattern": "feature/*",
  "path_prefix": "apps/web",
  "revision": 0
}
```

Use the returned revision for the next edit. A stale revision returns HTTP 409. Patterns match the source branch exactly or with a trailing wildcard. An empty path matches all files. A push compares the previous and current heads. Opening a pull request compares its base and head. Matching push and PR events share a run for the same branch, SHA and configuration revision. New heads cancel older queued builds on that branch. Running jobs finish first.

Use `POST /api/v1/repositories/{repo_id}/runs/{run_id}/retry` for a failed or cancelled automatic run. Repeating the request returns the same attempt ID. To retry another failure, use that attempt's ID. Manual dispatch remains available. The status context `ci/automatic` is reserved for automatic runs.

Scheduling runs inside Git and PR request handlers. A scheduling failure is logged and does not undo a successful push. Check the Runs tab after failures. A protected merge requiring checks needs at least one reported status and all reported statuses must succeed.

### Issue delivery activity

`GET /api/v1/issues/{issue_id}/delivery` uses the issue detail permissions. It lists up to 100 current records, newest first, from pull requests linked to that ticket in the same project and from checks and jobs matching their head or merge SHA in the same repository. The web client fetches the data when the Delivery timeline opens. Each record includes its kind, label, repository, status, SHA, timestamp and actor when available. It does not infer a production deployment or customer verification from a successful merge or CI job.

### Delivery and planning additions

The issue delivery timeline also includes linked release, artifact and customer installation evidence subject to access checks. Under `/api/v1`, use the following routes with the current session.

- `GET/POST /issues/{issue_id}/exchange` lists and processes partner exchange records.
- `GET/POST /issues/{issue_id}/proposals` lists or drafts assistance proposals. Submit review actions to `POST /issues/{issue_id}/proposals/{proposal_id}`.
- `POST /workspaces/{workspace_id}/automations/preview` evaluates sample input without publishing a rule.
- `GET/POST /workspaces/{workspace_id}/extensions` lists the catalog and processes lifecycle actions.

Automated comments carry an [Automation] prefix and use the latest rule publisher. A version without a current owner or admin publisher cannot post. Republish legacy rules to record the publisher. Assignment and notification actions recheck workspace membership at execution time. See [operations and acceptance tests](implementation/roadmap-operations.md).

### Review, testing and execution history

- Delivery events now include `project_id` and optional `repository_id` and `run_id` for direct navigation to a pull request or job run.
- `GET /api/v1/issues/{issue_id}/matches?dismissed=true` returns the top 30 dismissed matches. POST a candidate ID and decision to the matches endpoint. Use `undo_dismissed` or `undo_grouped` to remove the corresponding decision. A conflicting decision returns HTTP 409.
- `POST /api/v1/issues/{issue_id}/cases/import` accepts a JSON object with a build, operation_id UUID and 1–500 tests. Each test includes suite, title, outcome and notes. Duplicate suite/title pairs abort the transaction. Repeating the same operation on a case with conflicting evidence returns HTTP 409. Imported outcomes represent user-submitted results.
- New automation executions include a nullable sample of rule inputs visible to workspace administrators. Earlier rows have no sample. Event times describe execution, including delayed executions.
- Specialist generation returns the source ticket identifier, its update timestamp, description availability and ordered public comment IDs. The source list describes the supplied context. A model citation still requires review. Direct specialist comment posting is rejected.
- The extension catalog exposes the latest 100 successful actions. Each installed extension has a shared limit of 60 runs per minute per workspace. The API returns HTTP 429 above the limit.

---

## Agile, Workflow & Self-Hosting Power Features (v1.5.0)

- **Manual Ticket Worklogs:** `GET/POST /api/v1/projects/{project_id}/issues/{issue_id}/worklogs` and `DELETE .../worklogs/{worklog_id}` — Logs manual minutes and notes alongside live timers.
- **Sprint Commitment & Scope-Change Report:** `GET /api/v1/projects/{project_id}/sprints/{sprint_id}/scope-report` — Returns initial committed scope, mid-sprint additions/removals, completion percentage, and scope creep metrics.
- **Cross-Project Unified Board:** `GET /api/v1/workspaces/{workspace_id}/portfolio/board` — Aggregates active issues across workspace projects (respecting private-project membership) into a unified category board.
- **Workflow Transition Validators & Post-Functions:** `GET/POST /api/v1/projects/{project_id}/workflow/validators` and `DELETE .../validators/{validator_id}` — Enforces server-side transition rules (`require_assignee`, `require_resolution`, `require_description`, `require_comment`, `post_set_resolution`).
- **Saved Filter Digest Subscriptions:** `GET/POST /api/v1/projects/{project_id}/filter-subscriptions` and `DELETE .../filter-subscriptions/{subscription_id}` — Schedules recurring saved-filter digest notifications.
- **Server-Side JQL History & Sorting:** `GET /api/v1/projects/{project_id}/issues?jql=...` — Supports `status WAS "..."`, `status CHANGED`, `priority CHANGED`, and `ORDER BY` clauses.
- **Workspace Backup & SHA-256 Integrity Verifier:** `POST /api/v1/workspaces/{workspace_id}/backups/export` and `POST /api/v1/workspaces/{workspace_id}/backups/verify` — Generates signed workspace JSON snapshots and validates SHA-256 checksums.
- **PWA Web Push Subscriptions:** `GET/POST/DELETE /api/v1/push/subscriptions` — Registers and manages browser push notification endpoints.
