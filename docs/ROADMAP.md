# Kanbrix Roadmap

## Jira Cloud company-managed software project compatibility

Kanbrix uses the documented behavior of Jira Cloud company-managed software projects as its compatibility target. Kanbrix is licensed under the [GNU AGPL-3.0](../LICENSE).

| Area | Kanbrix coverage | Remaining compatibility work |
| --- | --- | --- |
| Board filters | Project saved/editable custom quick filters, multi-assignee & flag filters, rolling 24-hour update filter, and JQL-style query tokens (`OR`, multi-value lists, `points`, `resolution`, relative dates) | Full server-side JQL (`WAS`, `CHANGED`, `ORDER BY`) and filter email subscriptions |
| Board configuration | Workflow columns, issue ordering, swimlanes, WIP limits, card density, Calendar/Timeline/List/Summary/Releases views, multiple same-project boards with dedicated tickets, and per-board Dashboards | Multi-project board UI and custom card layout field picker |
| Planning | Backlog, sprint lifecycle, Jira-style board Releases modal & view, and Epic/parent progress rollups | Cross-project releases and advanced epic roadmap planning |
| Administration | Workspace roles, configurable issue fields, and project workflows | Shared schemes, granular project permissions, workflow conditions, validators, and post-functions |
| Reporting and integrations | CFD, burndown, velocity, lead/cycle time, Control Chart, CSV/JSON export, API, Jira/GitHub/Linear import, built-in AI Bot (OpenAI/Grok/OpenRouter/custom), MCP tools/resources/prompts, and Git webhook transitions | Sprint commitment/scope-change report and GitHub/GitLab OAuth |

Board filter acceptance checks cover a project with issues assigned to different users, timestamps on both sides of the rolling 24-hour cutoff, and enough issues to span multiple pages. The update filter must apply before pagination and work together with the existing assignee filter.

[Atlassian documentation for company-managed board quick filters](https://support.atlassian.com/jira-software-cloud/docs/configure-quick-filters/)

## Phase 1: Foundation (Completed)
- [x] Monorepo structure, Docker Compose, CI configuration
- [x] Rust Axum backend with structured logging, health checks, error models
- [x] React + Vite + TypeScript frontend with Tailwind CSS
- [x] Comprehensive documentation suite

## Phase 2: Authentication & Workspaces (MVP)
- [x] Argon2id password hashing and secure session authentication
- [x] Workspaces, organization memberships, and role-based permissions (Owner, Admin, Member, Viewer)
- [x] Workspace invitations and switcher

## Phase 3: Projects & Issues (MVP)
- [x] Project creation, unique project keys (e.g., `APP`, `CORE`)
- [x] Atomic gapless issue numbering per project
- [x] Issue CRUD (Task, Bug, Story, Epic)
- [x] Issue details, markdown descriptions, comments, and activity logs

## Phase 4: Modern Kanban Board (MVP)
- [x] Multi-status workflow columns (Backlog, Todo, In Progress, In Review, Done)
- [x] Drag-and-drop issue cards with dnd-kit
- [x] Persistent server-side ordering
- [x] Fast filtering by assignee, priority, type, and search keyword
- [x] Project saved filters and WebSocket board refreshes

## Phase 5: Agile Sprints & Backlog (MVP)
- [x] Sprint creation, duration planning, and sprint goal definition
- [x] Active sprint board and backlog issue assignment
- [x] Sprint lifecycle transitions (Planned -> Active -> Completed)
- [x] Notification center and workspace-scoped full-text search

## Phase 6: Production Hardening
- [x] Integration testing across tenant boundaries
- [x] Rate limiting middleware and CSRF defenses
- [x] Docker multi-stage builds and Nginx deployment templates

## Phase 7: Future Extensions
- [x] Live cursor and presence indicators
- [x] Git webhook issue linking and project-specific pull request transitions
- [ ] GitHub / GitLab OAuth setup
- [x] S3-compatible attachment storage
- [x] Sprint burndown, lead time and cycle time
- [x] Historical sprint velocity comparison
- [x] Custom workflow automation triggers
- [x] Swimlanes, WIP limits, bulk issue actions, Jira-style board releases, issue templates, and TOTP MFA
- [x] Multi-board support with dedicated tickets and per-board Dashboards
- [x] Multiple assignees, ticket impediment flags, and linked issue autocomplete
- [x] Built-in AI Bot (OpenAI, Grok/xAI, OpenRouter, custom OpenAI-compatible) with ticket assistance and `@bot` auto-replies
- [x] Keycloak OIDC SSO stack (`docker-compose.keycloak.yml`), Single Logout, workspace role sync, and optional SSO-only mode
- [x] Public shared project docs (`view`/`comment`/`edit`) with guest-attributed version history, conflict protection, highlight-to-comment, and highlight-to-create-issue
- [x] Public customer roadmap and feature voting portal (`/roadmap/:slug`)
- [x] AI Epic/Story breakdown with one-click subtask creation and AI-drafted release notes
- [x] Inline quick-edit in List view, native Slack/Discord/Teams webhook cards, private projects + members picker, and prebuilt GHCR Docker overlay
- [x] SLA policies with live board countdown badges, recurring scheduled issues, Workspace Portfolio dashboard, Audit Log CSV/JSON export, and inbound email-to-ticket webhooks

## Phase 8: Kanbrix Forge+ (Shipped in v1.3.0)
- [x] **Dev Hub Foundations:** Project Milestones, Release Binary Assets (SHA-256 + Local/S3 storage), Organization Teams, and Forgejo / Gitea importer
- [x] **Native Git Hosting & Code Browser (`/code`):** Bare Git storage (`GIT_REPOS_PATH`), Smart HTTP v1 (`git clone`/`push`/`pull` with PATs), branch/tag switcher, file tree & code viewer, `README.md` preview, commits & diffs, `.tar.gz` archives, Branch Protection Rules, and OpenSSH public key management
- [x] **Native Pull Requests & AI Code Reviewer:** PR lifecycle, diff & inline line commenting with resolve toggles, Merge / Squash / Rebase merge engine, `Closes KEY-123` automatic issue closing, and one-click **Review with AI Bot**
- [x] **Kanbrix Actions (CI/CD):** Self-hosted workspace runners (`kbx_run_...`), `FOR UPDATE SKIP LOCKED` job polling, workflow runs & logs, commit check statuses, masked CI secrets, and **Explain failure with AI Bot**
- [x] **Package & OCI Container Registry (`/packages`):** Built-in OCI / Docker Registry v2 (`/v2/`), npm metadata, Cargo sparse index, PyPI, and generic package uploads with zero-copy streaming Local/S3 storage
- [x] **ForgeFed Federation & Enterprise Hardening:** RFC 7033 WebFinger, ActivityPub Repository actor/inbox/outbox (`/ap/repos/...`), GPG/SSH commit signature `Verified` badges, RFC 7644 SCIM 2.0 user provisioning (`/api/v1/scim/v2/Users`), live System Status + Prometheus `/metrics`, Kubernetes Helm chart, and full-showcase one-click **Load sample project**

## Phase 9: Service Desk, Customer Portal & ITIL (Jira Service Management Parity)
- [x] **Tier 1 — Branded Customer Portal & Support Foundations:** Customer Organizations with email-domain auto-linking, branded Help Center (`/portal/:slug`) with Argon2id customer accounts, Request Types with conditional (`show_when`) dynamic forms, customer-facing status labels, internal agent notes (`is_internal`) vs customer replies with two-way email threading (`Message-ID`/`In-Reply-To`/`References`), 100 MiB portal attachments (PDF/images/videos + clipboard paste + inline preview/removal), and inline request/reply editing locked automatically once assigned or in progress
- [x] **Tier 2 — Service Desk Operations:** Business-hours SLA calendars & condition-based SLA rules with pause/resume, Service Desk Queues (`round_robin` & `least_loaded` auto-assignment), Canned Responses, 1–5 star CSAT surveys (`/csat/:token`), Knowledge Base deflection analytics, and Portal Virtual Support Assistant
- [x] **Tier 3 — Enterprise ITIL & Assets/CMDB:** Multi-approver workflow gates, Change Management with freeze/maintenance windows & CI/CD deployment gates, Alert ingestion & deduplication (`/api/v1/public/alerts/{token}`), On-Call rotation schedules, Public Statuspage (`/status/:slug`), Problem Management with one-click linked incident bulk resolution, and Workspace Assets & CMDB (`/assets`) with dependency graphs
- [x] **MariaDB Schema Parity & UI/UX Polish:** Generated 107-table MariaDB schema across 57 migrations, unified `SelectBox` dropdowns and `DateField` date/time pickers across the entire web app, and accessible Customer Portal auth modal
