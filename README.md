# Kanbrix · Open-source Jira alternative

[![CI](https://github.com/toozuuu/kanbrix/actions/workflows/ci.yml/badge.svg)](https://github.com/toozuuu/kanbrix/actions/workflows/ci.yml)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)
[![Container Images](https://github.com/toozuuu/kanbrix/actions/workflows/publish.yml/badge.svg)](https://github.com/toozuuu/kanbrix/pkgs/container/kanbrix-api)
[![GitHub Pages Demo](https://img.shields.io/badge/Demo-Live-brightgreen.svg)](https://toozuuu.github.io/kanbrix/#demo)

Self-hosted issue tracking for software teams. Kanban and Scrum boards, sprints, project docs, imports, and an MCP connector—on your own infrastructure.

[Try the demo](https://toozuuu.github.io/kanbrix/#demo) · [Install](#quick-start) · [Import from Jira](docs/IMPORT-FROM-JIRA.md) · [Roadmap](docs/ROADMAP.md) · [Buy Me a Coffee](https://buymeacoffee.com/toozuuu)

## Why Kanbrix?

| Capability | Kanbrix | Jira Cloud | Linear | Plane (CE) |
| --- | :---: | :---: | :---: | :---: |
| Self-hosted single Docker Compose | Yes | No | No | Yes |
| Lightweight Rust + React stack | Yes | — | — | Python/Next |
| Kanban, Scrum, List, Timeline, Calendar, Releases | Yes | Yes | Partial | Yes |
| Built-in Project Docs + public share links | Yes | Confluence ($$) | No | Pages |
| Public Roadmap & feature voting portal | Yes | Add-on ($$) | No | Paid |
| SLA countdown badges & recurring issues | Yes | JSM ($$) | No | Paid |
| Native AI Bot + MCP OAuth 2.1 server | Yes | Rovo ($$) | Limited | Paid |
| OIDC / Keycloak SSO + 2FA + Audit export | Yes | Enterprise ($$) | Enterprise ($$) | Paid |
| Open-source license | AGPL-3.0 | Proprietary | Proprietary | AGPL-3.0 |

## Features

- **Boards & sprints** — Multiple boards per project with dedicated tickets and per-board Dashboards, **Workspace Portfolio executive dashboard**, drag-and-drop Kanban with **live SLA countdown badges**, inline quick-edit List, Timeline, Calendar, Summary, Releases views, one-click board Release modal with AI-drafted notes, **public customer Roadmap & feature voting portal** (`/roadmap/:slug`), **recurring scheduled issues**, backlog planning, sprint lifecycle, Epic progress rollups, JQL-style filters (`OR`, lists, `points:>=5`), custom quick filters, CSV/JSON export, and live board refresh
- **Issues** — Tasks, bugs, stories, and epics with multiple assignees, impediment flags, **per-priority SLA policies**, **inbound email-to-ticket & reply-by-email webhooks**, priorities, due dates, labels, linked issue autocomplete, comments, attachments, Markdown/dark-mode Mermaid, hover copy-key, undo move toasts, and one-click **Copy for AI**
- **Docs & My Work** — Project docs in the same workspace with version history, conflict protection, **public share links** (`View only`, `Can comment`, or `Can edit` with guest version history attribution), **highlight-to-comment** inline discussions, and **highlight-to-create-issue**; one view of your open assignments
- **Organization** — Roles, **private projects & member picker**, **audit log viewer + CSV/JSON export**, invitations, custom issue forms, workflow templates, and draft → publish settings
- **Integrations** — Import from Jira, GitHub, Linear, or CSV/JSON; Git PR auto-linking; webhooks with native **Slack Block Kit**, **Discord Embed**, & **Microsoft Teams Adaptive Card** formatting and automation rules
- **AI Bot & MCP** — Built-in workspace **AI Bot** (OpenAI, Grok/xAI, OpenRouter, or custom OpenAI-compatible endpoints) for ticket Summarize/Triage/Break down → one-click subtasks, AI release notes, and `@bot` auto-replies, plus OAuth 2.1 + DCR and stdio MCP connector ([MCP guide](docs/MCP.md) · [Remote HTTPS OAuth](docs/MCP-OAUTH-HTTPS.md))
- **Auth** — Sessions, 2FA, personal access tokens, OAuth 2.1 connected apps, password reset, and OIDC SSO with ready-to-run **Keycloak** integration (Single Logout, workspace role sync, optional SSO-only mode; [Keycloak guide](docs/KEYCLOAK.md))
- **Self-hosting** — Docker Compose, optional Caddy TLS, local or S3-compatible attachment storage

## Screenshots

### Kanban board

![Customer Portal Kanban board with five workflow columns, color-coded labels, and issue priorities](docs/screenshots/kanban-board.png)

### Project dashboard

![Customer Portal dashboard showing issue counts, assignments, deadlines, and workload reports](docs/screenshots/project-dashboard.png)

### Ticket details

![Ticket details with a formatted description, member mentions, development commands, estimates, and time tracking](docs/screenshots/ticket-details.png)

<details>
<summary>More screenshots</summary>

### My Work

![My Work with open assignments organized by issue, project, status, and due date](docs/screenshots/my-work.png)

### Project docs

![Customer Portal docs with a page tree and the portal release checklist](docs/screenshots/project-docs.png)

### Settings

![Settings with section navigation, the workspace profile, and project management](docs/screenshots/settings.png)

### Landing page

![Kanbrix landing page with the interactive release board, project docs, and ticket tools](docs/screenshots/landing.png)

</details>

## Quick start

Requires Git and Docker Compose.

```sh
git clone https://github.com/toozuuu/kanbrix.git
cd kanbrix
docker compose up --build --wait
```

Open [http://localhost:5173](http://localhost:5173).

| Service | URL |
| --- | --- |
| Web UI | http://localhost:5173 |
| API readiness | http://localhost:8080/ready |
| Swagger UI | http://localhost:8080/swagger-ui |

## Production

Set `SITE_URL` (public HTTPS origin) and `POSTGRES_PASSWORD`, then:

```sh
# Fast deploy with prebuilt multi-arch GHCR images (~15 seconds):
docker compose -f docker-compose.production.yml -f docker-compose.prebuilt.yml up -d --pull always --wait

# Or build from source:
docker compose -f docker-compose.production.yml up --build -d
```

Optional HTTPS with Caddy:

```sh
# DOMAIN and SITE_URL=https://$DOMAIN in .env.production
docker compose --env-file .env.production \
  -f docker-compose.production.yml \
  -f docker-compose.caddy.yml up -d --build
```

Prebuilt multi-arch images and full VPS/backup/upgrade steps: [Deployment guide](docs/DEPLOYMENT.md).

## Everyday use

| Action | How |
| --- | --- |
| Create issue | Press **C** |
| Command palette | Press **.** or **/** |
| Switch board views | Press **1**–**5** (Board, List, Timeline, Calendar, Summary) or open **Releases** |
| Assign yourself | While editing, press **L**, then Save |
| Attachments | Drop files on an issue (up to 100 MiB each) |
| Share / AI context | **Copy issue link**, **Ask AI Bot**, or **Copy for AI** in the ticket header |
| Export issues | **CSV** / **JSON** in the board Display menu |
| Invite teammates | Settings → Team Members |
| Import / AI Bot / sync | Settings → Integrations |
| MCP for coding agents | [docs/MCP.md](docs/MCP.md) |

Boards refresh when teammates change issues. Dashboard reports cover up to 90 days of workflow history (lead time from creation, cycle time from first In Progress). The UI is English-only.

## Configuration highlights

- **Organization settings** — Draft branding, calendars, issue forms, roles, and templates; publish revisions; export/import history
- **Built-in AI Bot** — Configure OpenAI, Grok (xAI), OpenRouter, or custom OpenAI-compatible endpoints under Settings → Integrations for ticket assistance and `@bot` auto-replies
- **Webhooks & automation** — Manage destinations and rules under Settings → Integrations (env-based destinations still supported)
- **Email** — Configure SMTP/provider under Settings for invitations and password reset
- **OIDC SSO & Keycloak** — Set `OIDC_ISSUER` and `OIDC_CLIENT_ID` (see `.env.example`), or run `docker compose -f docker-compose.yml -f docker-compose.keycloak.yml up --build` for a pre-configured Keycloak stack with Single Logout and optional role sync ([Keycloak guide](docs/KEYCLOAK.md))
- **Attachments** — Local volume by default; set `STORAGE_BACKEND=s3` for S3-compatible storage

Details: [Deployment](docs/DEPLOYMENT.md) · [Keycloak](docs/KEYCLOAK.md) · [Architecture](docs/ARCHITECTURE.md) · [API](docs/API.md)

## Development

```sh
# API (Rust) — needs a migrated PostgreSQL database
cargo test

# Web (Node.js 24+)
cd apps/web
npm ci
npm run lint
npm test
npm run build

# Refresh OpenAPI client types with the API running
npm run generate:api
```

| Path | Role |
| --- | --- |
| `apps/api` | Rust / Axum API and migrations |
| `apps/web` | React / Vite frontend |
| `apps/mcp` | MCP ticket connector |
| `deploy` | Dockerfiles, Nginx, Caddy |

More: [Development guide](docs/DEVELOPMENT.md) · [Contributing](CONTRIBUTING.md)

## Support the project

If Kanbrix helps your team, you can [Buy Me a Coffee](https://buymeacoffee.com/toozuuu).

## License

Kanbrix is licensed under the [GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE). You are free to self-host, modify, and use Kanbrix for personal or commercial teams; if you run a modified version as a network service, you must make your modified source available under AGPL-3.0. For commercial licensing exceptions, contact `sachindilshan040@gmail.com`.
