# Kanbrix · Open-Source Jira Alternative & Self-Hosted Software Forge (v1.3.0)

[![CI](https://github.com/toozuuu/kanbrix/actions/workflows/ci.yml/badge.svg)](https://github.com/toozuuu/kanbrix/actions/workflows/ci.yml)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)
[![Container Images](https://github.com/toozuuu/kanbrix/actions/workflows/publish.yml/badge.svg)](https://github.com/toozuuu/kanbrix/pkgs/container/kanbrix-api)
[![GitHub Pages Demo](https://img.shields.io/badge/Demo-Live-brightgreen.svg)](https://toozuuu.github.io/kanbrix/#demo)

Self-hosted agile project management **and** software forge for engineering teams — Kanban & Scrum boards, sprints, project docs, native Git hosting, pull requests with AI code review, self-hosted CI/CD Actions, built-in OCI/npm/Cargo/generic package registry, ForgeFed federation, and an MCP connector on your own infrastructure.

[Try the demo](https://toozuuu.github.io/kanbrix/#demo) · [Install](#quick-start) · [Compare](docs/COMPARE.md) · [Import from Jira](docs/IMPORT-FROM-JIRA.md) · [Roadmap](docs/ROADMAP.md) · [Buy Me a Coffee](https://buymeacoffee.com/toozuuu)

## Why Kanbrix v1.3.0?

| Capability | Kanbrix v1.3.0 | Jira Cloud | Linear | Plane (CE) | Forgejo |
| --- | :---: | :---: | :---: | :---: | :---: |
| Self-hosted single Docker Compose & Helm | Yes | No | No | Yes | Yes |
| Lightweight Rust + React stack | Yes | — | — | Python/Next | Go |
| Kanban, Scrum, List, Timeline, Calendar, Releases | Yes | Yes | Partial | Yes | Basic |
| Built-in Project Docs + public share links | Yes | Confluence ($$) | No | Pages | Wiki |
| Native Git Hosting (Smart HTTP, Code Browser, SSH Keys) | Yes | Bitbucket ($$) | No | No | Yes |
| Pull Requests, Inline Diff Review & AI Code Reviewer | Yes | Bitbucket ($$) | No | No | Yes (no AI) |
| Self-Hosted CI/CD Actions Runners & AI Failure Triage | Yes | Pipelines ($$) | No | No | Yes (no AI) |
| Built-In Package & OCI Container Registry (`/v2/`) | Yes | External | No | No | Yes |
| Milestones, Org Teams & SHA-256 Release Assets | Yes | Partial | Cycles | Cycles | Yes |
| Public Roadmap, SLA Countdowns & Recurring Issues | Yes | JSM ($$) | No | Paid | No |
| ForgeFed / ActivityPub & Enterprise SCIM 2.0 | Yes | Atlassian Guard ($$) | Enterprise | Paid | Beta |
| Native AI Bot + MCP OAuth 2.1 server | Yes | Rovo ($$) | Limited | Paid | No |
| Open-source license | AGPL-3.0 | Proprietary | Proprietary | AGPL-3.0 | GPL-3.0 |

## Features

- **Boards, sprints & milestones** — Multiple boards per project with dedicated tickets and per-board Dashboards, **Workspace Portfolio executive dashboard**, drag-and-drop Kanban with **live SLA countdown badges**, inline quick-edit List, Timeline, Calendar, Summary, **Releases & Milestones** (with downloadable SHA-256 binary assets), one-click board Release modal with AI-drafted notes, **public customer Roadmap & feature voting portal** (`/roadmap/:slug`), **recurring scheduled issues**, backlog planning, sprint lifecycle, Epic progress rollups, JQL-style filters (`OR`, lists, `points:>=5`), custom quick filters, CSV/JSON export, and live board refresh
- **Native Git hosting & Code Browser (`/code`)** — Self-hosted bare Git repositories with **Smart HTTP v1** (`git clone`/`push`/`pull` via PATs or credentials), branch/tag switcher, file tree & line-numbered code viewer, inline `README.md` preview, commit log with `Verified` signature badges and colored diffs, `.tar.gz` archives, **Branch Protection Rules**, and **OpenSSH public key management** (SHA-256 fingerprints)
- **Pull Requests & AI Code Review** — Native PR workflow with changed-file stats, unified diff, resolvable inline line comments, **Merge / Squash / Rebase** merge strategies, automatic `Closes KEY-123` issue closing on merge, branch protection approval & CI status enforcement, and one-click **Review with AI Bot**
- **Kanbrix Actions (CI/CD)** — Self-hosted workspace runners (`kbx_run_...`), `FOR UPDATE SKIP LOCKED` job dispatch, workflow runs & terminal job logs, commit check statuses, write-only masked CI secrets, and one-click **Explain failure with AI Bot**
- **Package & OCI Container Registry (`/packages`)** — Built-in **OCI / Docker Registry v2** (`/v2/`), **npm** metadata, **Cargo Sparse Index**, **PyPI**, and **Generic** artifact hosting with zero-copy streaming Local/S3 storage and SHA-256 digests
- **Issues & Docs** — Tasks, bugs, stories, and epics with multiple assignees, impediment flags, **per-priority SLA policies**, **inbound email-to-ticket webhooks**, Markdown/dark-mode Mermaid, **Copy for AI**; project docs with version history, conflict protection, **public share links** (`View only`, `Can comment`, `Can edit`), **highlight-to-comment**, and **highlight-to-create-issue**
- **Organization, Federation & Enterprise** — **Organization Teams**, **Enterprise SCIM 2.0 provisioning** (`/api/v1/scim/v2/Users`), **ForgeFed / ActivityPub & WebFinger** federation for public repos, private projects & member picker, **audit log viewer + CSV/JSON export**, live **System Status & Prometheus `/metrics`**, and **one-click Load Sample Project** seeding every feature end to end
- **Integrations, AI Bot & MCP** — Import from **Jira**, **GitHub**, **Forgejo / Gitea**, **Linear**, or CSV/JSON; native **Slack**, **Discord**, & **Microsoft Teams** webhook cards; built-in workspace **AI Bot** (OpenAI, Grok/xAI, OpenRouter, custom OpenAI-compatible) plus OAuth 2.1 + DCR and stdio MCP connector ([MCP guide](docs/MCP.md) · [Remote HTTPS OAuth](docs/MCP-OAUTH-HTTPS.md))
- **Auth & Self-hosting** — Sessions, TOTP 2FA, PATs, OAuth 2.1, OIDC SSO with ready-to-run **Keycloak** ([Keycloak guide](docs/KEYCLOAK.md)), Docker Compose, optional Caddy TLS, **Kubernetes Helm chart** (`deploy/helm/kanbrix/`), Render Blueprint (`render.yaml`), and Local or S3-compatible storage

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
| Code & Git Smart HTTP | http://localhost:5173/code · `http://localhost:5173/git/<workspace>/<repo>.git` |
| Package & OCI Registry | http://localhost:5173/packages · `http://localhost:5173/v2/` |
| API readiness & Prometheus metrics | http://localhost:8080/ready · http://localhost:8080/metrics |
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

## Hardware requirements

Because Kanbrix compiles to a native Rust binary (~40 MB runtime RAM) backed by PostgreSQL, Redis, and Nginx, it runs on modest hardware across `linux/amd64` and `linux/arm64`:

| Profile | Team Size | CPU | RAM | Disk | Notes |
| --- | --- | --- | --- | --- | --- |
| **Minimum (Prebuilt GHCR)** | 1–15 users | 1 vCPU | 1 GB | 10 GB SSD | ~350–500 MB idle RAM; great for a \$4–\$6/mo VPS or Raspberry Pi 4/5 |
| **Recommended (Team / Forge+)** | 15–100 users | 2 vCPU | 2–4 GB | 40 GB NVMe | Boards, Docs, Git hosting, Pull Requests, and Package Registry |
| **Organization / Cluster** | 100+ users | 4+ vCPU | 8 GB | 100 GB+ / S3 | Kubernetes Helm (`deploy/helm/kanbrix`), SCIM 2.0, heavy Git/OCI traffic |

- **Building from source** (`docker compose up --build`): **2+ vCPU and 4 GB RAM** (or 2 GB RAM + 2 GB swap) for Rust & Vite compilation.
- **Optional add-ons**: Bundled **Keycloak SSO** adds ~512 MB–1 GB RAM; **Kanbrix Actions CI runners** run on separate worker hosts sized for your pipelines.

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
| Invite teammates & teams / SCIM | Team Members (`/members`) |
| Git, PRs & CI Actions | Code (`/code`) |
| OCI / npm / Cargo / Generic packages | Packages (`/packages`) |
| Import / AI Bot / sync | Settings → Integrations |
| Live System Status | Settings → System (`/settings?view=system`) |
| Try everything in one click | **Load sample project** on the Projects page |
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
