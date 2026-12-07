# Kanbrix Architecture & Design

Kanbrix is architected as a modular monolith balancing high developer velocity, extreme runtime efficiency, and clean domain isolation.

## Architectural Principles

1. **Modular Monolith over Microservices**: Single deployable binary for the backend, eliminating distributed transaction overhead, network latency, and operational sprawl.
2. **Explicit Domain Boundaries**: Code is grouped into cohesive domain modules:
   - `auth`: Registration, session lifecycle, password reset, Argon2id security, TOTP MFA, OAuth 2.1 provider, and OIDC SSO (Keycloak single logout, back-channel `OIDC_INTERNAL_URL`, workspace role sync, optional `AUTH_ALLOW_LOCAL_LOGIN`).
   - `workspaces`: Multi-tenant boundary, organization lifecycle, workspace settings, webhooks, automations, and built-in AI Bot configuration (`ai_bot`).
   - `members`: Workspace roles (Owner, Admin, Member, Viewer), invitations.
   - `projects`: Project spaces, project keys (e.g. `PROJ`), multi-board management (`project_boards`), saved quick filters, version releases (`project_releases`), project docs with public sharing (`view`/`comment`/`edit`), guest-attributed version history (`project_doc_versions`), inline highlighted comments (`project_doc_comments`), and issue counter sequencing.
   - `workflows`: Issue status categories (Backlog, Todo, InProgress, InReview, Done) and transitions.
   - `issues`: Issue CRUD, types (Task, Bug, Story, Epic), priorities, multiple assignees (`issue_assignees`), board scoping (`board_id`), impediment flags, and parent-child links.
   - `comments`: Discussion threads on issues, `@mentions`, and optional `@bot` AI auto-replies.
   - `labels`: Workspace-scoped tags with custom colors.
   - `sprints`: Agile planning, backlog organization, sprint lifecycle.
   - `notifications`: In-app notification triggers and unread counters.
   - `audit`: Immutable activity tracking for project and issue events.
3. **Tenant Isolation**: Every database interaction enforces the workspace boundary. Client requests are never trusted regarding tenant access; access is verified against authenticated session state.
4. **Strong Typing & Safety**: SQLx provides compile-time query verification and parameterized execution preventing SQL injection. Serde and Zod guarantee strict contract serialization.

## Backend Layers

- **Routes / Handlers**: Thin Axum handlers deserializing input, applying auth extractors, invoking domain services, and returning structured responses.
- **Extractors & Middleware**: Authenticated user extractor, workspace permission guard, rate limiting, request tracing, CORS, security headers.
- **Domain Services**: Business logic, status state transitions, atomic issue number generation, notification dispatch.
- **Repositories**: Direct SQLx queries using Postgres connection pools.
- **Database Migrations**: Versioned SQL files managed by SQLx migrations.

## Database Schema Model

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : has
    USERS ||--o{ WORKSPACE_MEMBERS : belongs_to
    WORKSPACES ||--o{ WORKSPACE_MEMBERS : contains
    WORKSPACES ||--o{ PROJECTS : contains
    WORKSPACES ||--o{ LABELS : defines
    WORKSPACES ||--o| WORKSPACE_AI_BOT_SETTINGS : configures
    PROJECTS ||--o{ PROJECT_BOARDS : organizes
    PROJECTS ||--o{ PROJECT_RELEASES : ships
    PROJECTS ||--o{ PROJECT_DOCS : documents
    PROJECT_DOCS ||--o{ PROJECT_DOC_VERSIONS : versions
    PROJECT_DOCS ||--o{ PROJECT_DOC_COMMENTS : discusses
    PROJECTS ||--o{ ISSUE_STATUSES : configures
    PROJECTS ||--o{ SPRINTS : plans
    PROJECTS ||--o{ ISSUES : tracks
    ISSUES ||--o{ ISSUE_ASSIGNEES : assigned_to
    ISSUES ||--o{ COMMENTS : has
    ISSUES ||--o{ ISSUE_LABELS : tagged_with
    LABELS ||--o{ ISSUE_LABELS : tags
    ISSUES ||--o{ ACTIVITY_LOGS : logs
    USERS ||--o{ NOTIFICATIONS : receives
```

## Concurrency & Data Integrity

- **Per-Project Issue Numbers**: Generated inside transactions with `UPDATE projects SET issue_counter = issue_counter + 1 WHERE id = $1 RETURNING issue_counter`. This guarantees gapless, collision-free human identifiers (e.g., `APP-101`) even under heavy concurrent load.
- **Kanban Order**: Manual ordering uses numeric `position` floating coordinates or dense indexing updated via reorder requests.
- **Optimistic Concurrency**: Issues track `updated_at` timestamps to reject stale edits and prevent conflicting overrides.
