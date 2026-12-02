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
Revokes the current session and clears the session cookie.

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
Fetches issues for a project with optional filters (`status_id`, `assignee_id`, `type`, `priority`, `sprint_id`, `search`).

### POST /api/v1/projects/{project_id}/issues
Creates a new issue. Atomically generates an issue number (e.g. `CP-1`).

**Request Body:**
```json
{
  "title": "Implement OAuth2 login with GitHub",
  "description": "Allow developers to sign in using GitHub credentials.",
  "type": "Story",
  "priority": "High",
  "status_id": "...",
  "assignee_id": null,
  "sprint_id": null,
  "due_date": "2026-12-01T00:00:00Z"
}
```

### GET /api/v1/issues/{issue_id}
Fetches detailed issue information, comments, and activity timeline.

### PATCH /api/v1/issues/{issue_id}
Updates issue properties (title, description, status, position, priority, assignee, sprint).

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
