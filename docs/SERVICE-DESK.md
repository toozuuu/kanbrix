# Open-Source Self-Hosted Jira Service Management Alternative (ITSM & CMDB)

Kanbrix includes a full IT Service Management (ITSM) suite alongside engineering boards, native Git hosting, and CI/CD—deployed in the same self-hosted Rust binary with zero per-agent or per-seat fees under **GNU AGPL-3.0**.

## What Is Included Out of the Box

| Capability | How Kanbrix Implements It |
| --- | --- |
| **Branded Customer Help Center** | Public `/portal/<slug>` portal per project with custom branding, isolated customer sessions, Knowledge Base article suggestions, interactive Virtual Agent deflection, dynamic request forms, file attachments (up to 100 MiB), and customer fix confirmation. |
| **Service Queues & Auto-Assignment** | Built-in queues (`All Open`, `Unassigned`, `Assigned to Me`, `Urgent`, `Waiting for Customer`) plus custom filtered queues with round-robin or load-balanced assignment and reusable canned responses. |
| **Business-Hours SLA Engine** | Named timezone SLA calendars, working days/hours, holiday exclusions, priority/tier-matched first-response and resolution targets, pause-on-status rules, and escalation alerts. |
| **CAB Approvals & Deployment Gates** | Multi-approver sign-offs bound to specific commits, change freeze windows, and protected deployment environments enforced atomically when self-hosted CI/CD runners pick up deployment jobs. |
| **Incident Alerts, On-Call & Statuspage** | Webhook alert ingestion with deduplication, rotating on-call schedules with escalation timers, public component Statuspage (`/status/<slug>`), and customer-facing incident updates. |
| **Problem Management** | Root-cause tracking, documented workarounds, known-error database records, and bulk resolution of linked incidents. |
| **Assets & CMDB Inventory** | Structured object schemas (servers, microservices, hardware, licenses), JSON attributes, and upstream/downstream dependency graphs (`runs_on`, `depends_on`, `hosts`). |
| **Customer Satisfaction (CSAT)** | One-click tokenized CSAT surveys (`/csat/<token>`) with response analytics directly in the Service Desk dashboard. |
| **End-to-End Delivery Timeline** | Trace a customer support ticket through engineering issue, branch, Pull Request, CI checks, release artifact, environment deployment, and customer verification in one view. |

## Quick Setup in 3 Minutes

1. **Deploy Kanbrix** with Docker Compose (`1 vCPU / 1 GB RAM` minimum) or bare-metal Rust + PostgreSQL / MariaDB. See the [Docker & Kubernetes Deployment Guide](DEPLOYMENT.md).
2. **Create or open a project**, choose the **IT Service Desk** or **Incident Management** template, or click **Load sample project** to explore a seeded workspace.
3. **Open Service Desk → Portal, Forms & Orgs**, enable your Customer Help Center slug (for example `/portal/support`), add Request Types with custom fields, and share the link with customers.
4. **Configure SLAs, Approvals & Assets**:
   - Add a timezone-aware SLA calendar and response/resolution rules under **SLAs, CSAT & KB**.
   - Define protected deployment environments and change freeze windows under **Approvals & Changes**.
   - Register servers, databases, and microservices under **Assets & CMDB** (`/assets`) and link dependencies for instant blast-radius visibility.

## Why Teams Replace Paid ITSM Add-Ons with Kanbrix

- **One ticket from customer to production**: Support agents, developers, and SREs share the same issue graph while keeping internal notes, customer portal sessions, and customer organizations strictly separated.
- **No per-agent pricing**: Add unlimited support agents, approvers, and portal customers on your own hardware.
- **Self-hosted AI optional**: Use Knowledge Base deflection, Virtual Agent Q&A, or connect a self-hosted Ollama / OpenAI-compatible model with daily request budgets and role controls—or run 100% offline with zero AI accounts.

## Related Guides

- [Kanbrix vs Jira Cloud, Linear, Plane & Forgejo](COMPARE.md)
- [Self-host Kanbrix with Docker Compose & Kubernetes](DEPLOYMENT.md)
- [Import from Jira, GitHub, Linear & Forgejo](IMPORT-FROM-JIRA.md)
- [Keycloak OIDC SSO & SCIM 2.0 Provisioning](KEYCLOAK.md)
- [Kanbrix Architecture Overview](ARCHITECTURE.md)
