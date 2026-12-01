# Kanbrix · Open-source Jira alternative

Kanbrix is a self-hosted issue tracker for software teams. Run it with Docker Compose to get drag-and-drop Kanban boards, a sprint backlog, and configurable workflows on your own infrastructure.

Kanbrix is an independent Jira alternative. The [roadmap](docs/ROADMAP.md) tracks compatibility with Jira Cloud company-managed software projects.

[Try the interactive demo](https://toozuuu.github.io/kanbrix/#demo) · [Install with Docker](#run-locally) · [Import from Jira](docs/IMPORT-FROM-JIRA.md) · [Fork Kanbrix](https://github.com/toozuuu/kanbrix/fork) · [Buy Me a Coffee](https://buymeacoffee.com/toozuuu)

## What you can do

- Create tasks, bugs, stories, and epics with priorities, due dates, and comments.
- Write project docs in Markdown, including Mermaid diagram fences.
- Drag issues between workflow columns. Filter the board by assignment, priority, issue type, overdue status, or updates in the last 24 hours.
- Plan sprints from the backlog and follow project completion on the dashboard.
- Manage workspace members and keep project data on your own infrastructure.

## Screenshots

### Kanban board

![Customer Portal Kanban board with five workflow columns, color-coded labels, and issue priorities](docs/screenshots/kanban-board.png)

### Project dashboard

![Customer Portal dashboard showing issue counts, assignments, deadlines, and workload reports](docs/screenshots/project-dashboard.png)

### Ticket details

![Ticket details with a formatted description, member mentions, development commands, estimates, and time tracking](docs/screenshots/ticket-details.png)

<details>
<summary>My Work, project docs, and settings</summary>

### My Work

![My Work with open assignments organized by issue, project, status, and due date](docs/screenshots/my-work.png)

### Project docs

![Customer Portal docs with a page tree and the portal release checklist](docs/screenshots/project-docs.png)

### Settings

![Settings with section navigation, the workspace profile, and project management](docs/screenshots/settings.png)

</details>

### Landing page

![Kanbrix landing page with the interactive release board, project docs, and ticket tools](docs/screenshots/landing.png)

## Run locally

Install Git and Docker with Compose. Then clone Kanbrix and start the database, API, and web interface.

```sh
git clone https://github.com/toozuuu/kanbrix.git
cd kanbrix
docker compose up --build --wait
```

Open [Kanbrix](http://localhost:5173). The API exposes a [readiness check](http://localhost:8080/ready) and [Swagger UI](http://localhost:8080/swagger-ui).

## Working with issues

Issue descriptions and comments support Markdown with a preview and a rich-text editor. Open an issue to attach files by dropping them into the attachments area or using the file chooser. Each file can be up to 100 MiB. Self-hosted installations should back up the uploads volume alongside PostgreSQL.

Use **Copy issue link** in the issue details to share a link with workspace members. Developers can also read tickets, create follow-on work, comment, and update status from Cursor, GitHub Copilot Chat in VS Code, or Claude Code after setting up the [Kanbrix MCP connector](docs/MCP.md).

Self-hosters can [run the MCP connector in Docker and connect over SSH](docs/MCP.md#deploy-the-connector-with-docker), or expose a public HTTPS MCP endpoint with [Auth0 on the board URL](docs/MCP-OAUTH-HTTPS.md) for ChatGPT and other remote assistants on any cloud host.

Press **C** to create an issue or **.** to open the command palette. Search the palette for an issue key across the current workspace or jump to a settings section. While editing an issue, press **L** to select yourself as the assignee, then choose **Save**. Boards automatically refresh when a teammate changes an issue.

The dashboard reports show up to 90 days of recorded workflow history, with a sprint selector for burndown. Lead time starts at issue creation and cycle time starts at the first In Progress transition. Both finish at first completion. Issues predating history collection contribute to flow counts and are excluded from timing averages.

The product UI is English-only. Redis caches workspace and project metadata when available. With the API running locally, run `npm run generate:api` in `apps/web` to refresh frontend types from the published OpenAPI document. Run `npm test` there for component and live-board hook tests.

## Configuring an organization

Sign in as the workspace owner and open **Settings**. Changes to branding, calendars, issue forms, roles and templates start as a draft. Review the affected settings and publish a revision. History supports exporting JSON, importing a draft, and restoring an earlier revision. Restoring creates a new revision. Existing project workflows and issue data have independent lifecycles.

For a support desk, add a Ticket type and a Customer impact field in **Issue forms**. Mark the field required for Ticket. In **Templates**, add a Support template with Triage and Resolved columns, assign Resolved to the Done category, and disable sprints. Choose Support when creating a project. To adapt an existing project, preview its workflow, choose destinations for any removed columns with issues, and publish. Required organization fields stay visible when project form overrides are enabled.

Project workflow delegation requires both the organization delegation switch and an individual member assignment. Owners control role restrictions. The issue type and priority lists use their stored text values. Changing those lists affects future selections and preserves the text on existing issues. Custom fields use IDs, and select options support separate display labels.

**Integration events** support issue creation, status changes and deadlines within the next 24 hours. Configure the events and assignee notifications under Settings. A workspace administrator can issue or revoke a bearer token for the workspace event feed and incoming Git webhooks. Page through the feed with the last received event ID in the `after` query parameter.

For outbound delivery, the installation operator supplies `KANBRIX_WEBHOOK_DESTINATIONS` as a JSON object keyed by workspace UUID. Each workspace maps a destination name to an HTTPS URL and an optional bearer token. For example:

```json
{
  "00000000-0000-4000-8000-000000000001": {
    "team-events": { "url": "https://events.example.org/kanbrix" }
  }
}
```

Restart the API after changing the environment. Workspace admins can then select their destination by name. Delivery is asynchronous. Receivers should deduplicate the `X-Kanbrix-Event-Id` header. Failed deliveries can be retried from the recent-events list after five attempts. Organization configuration exports omit destinations, tokens, issue data and individual project permissions.

For local installation, VPS setup, HTTPS, backups, restore, upgrades, and troubleshooting, see the [self-hosting guide](docs/DEPLOYMENT.md).

## Syncing from Jira, GitHub, Linear & Git Webhooks

- **External Sync & Import**: Under **Settings → Integrations**, workspace admins can fetch and preview tickets from **Jira** (Cloud REST v3 or Server/DC v2), **GitHub Issues**, **Linear**, or **CSV/JSON** exports, and map external statuses to Kanbrix workflow columns. Re-syncing from a connected source matches issues by their source and external ID. You can also export any project's issues to CSV or JSON, or click **Load sample project** on **Projects** to seed a demo project in seconds.
- **Git PR Auto-Linking**: Point a GitHub or GitLab webhook at `POST /api/v1/workspaces/{workspace_id}/integrations/git-webhook` with `Authorization: Bearer <integration_feed_token>`. Issue keys like `CORE-12` in PR titles or commit messages automatically post a link comment and transition the issue (`opened` → `InReview`, `merged` → `Done`).

Jira, GitHub, and Linear previews follow pagination up to 10,000 items. For GitHub, this limit includes pull requests, which are excluded from the import. The preview reports when the limit is exceeded. Jira rich-text descriptions transfer as plain text. Imports report created, updated, and skipped counts. If a connected source matches an external ID on an older issue whose source was never recorded, the import skips that row and explains why in the import report. Database errors roll back the entire import.

Under **Settings > Integrations**, select the opened and merged pull-request destinations for the active project. The defaults use the In Review and Done categories.


## Production deployment

Set `SITE_URL` to the public HTTPS origin and `POSTGRES_PASSWORD` to a randomly generated URL-safe secret in the deployment environment. Put the web service behind a TLS reverse proxy that forwards to `127.0.0.1:5173`, then start the production stack.

```sh
docker compose -f docker-compose.production.yml up --build -d
```

 The production configuration uses separate volumes, secure cookies, a private API and database, and starts with an empty workspace database. The first user can register from the web UI. Apply per-client request limits at the TLS proxy when it shares a single source address with Nginx.

Workspace owners and admins can invite teammates by email from **Team Members**. Invitees use the link with the invited email address to sign up or sign in. The link expires after seven days, and resending an invitation replaces the previous link. Configure **Settings → Integrations → Email** and enable invitations for email delivery, or copy the link to share it privately.

The Compose CI job restores PostgreSQL and an uploads archive, starts a separate API, signs in and compares a restored attachment with its original contents. Back up the uploads volume separately when using local attachment storage. To compare board and deadline query plans on a disposable seeded database, run `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v size=1000 -f scripts/benchmark.sql`. The fixture rolls back after reporting the plans.

For a public site, set `SITE_URL` to its full HTTPS origin in your Compose environment or root `.env` file before building the web image. The build uses that origin for the homepage canonical URL and sitemap. The public landing page is rendered to HTML at build time. Account and workspace routes carry a noindex directive.

## Architecture and development

The Rust modular monolith lives in `apps/api`, with Axum routes and SQLx migrations. The Vite frontend lives in `apps/web`. Dockerfiles and the Nginx configuration live in `deploy`.

- [Architecture](docs/ARCHITECTURE.md)
- [API reference](docs/API.md)
- [Development guide](docs/DEVELOPMENT.md)
- [Deployment guide](docs/DEPLOYMENT.md)
- [Contributing](CONTRIBUTING.md)

## Checks

Run `cargo test` from the workspace root with a migrated PostgreSQL database configured for SQLx. Use Node.js 24 for the frontend checks and run them from the repository root.

```sh
cd apps/web
npm ci
npm run lint
npm test
npm run build
```

## Support the project

If Kanbrix helps your team, you can [Buy Me a Coffee](https://buymeacoffee.com/toozuuu).

## License

Kanbrix is available under the [MIT License](LICENSE).
