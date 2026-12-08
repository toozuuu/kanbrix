# Kanbrix API Reference

All Kanbrix API endpoints are versioned under `/api/v1`.
The API accepts and returns JSON with standard HTTP status codes.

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
Fetches issues for a project with optional filters (`board_id`, `status_id`, `assignee_id`, `type`, `priority`, `sprint_id`, `flagged`, `search`).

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

## System Backups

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
