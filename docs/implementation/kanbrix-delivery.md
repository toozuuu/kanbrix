# Kanbrix Master Delivery Tracker

Persistent progress checklist for the 6-phase Kanbrix delivery roadmap (`v1.5`–`v2.0` planning labels; current package version `1.4.0`).

## Baseline & Environment

- **Branch**: `feat/jsm-service-management` (uncommitted working tree preserved; no commits or pushes made)
- **Verification Environment**:
  - Isolated PostgreSQL test container (`kanbrix-test-postgres`, `kanbrix_test` database, 72 migrations applied)
  - Rust `1.94.0-alpine` test image (`kanbrix-rust-tester:1.94`) with `cargo fmt`, `cargo clippy`, and `cargo test --locked`
  - Host Node.js 26 + npm for Web (`tsc`, Biome, Vitest, Vite production build), Plugin SDK tests, and MariaDB static schema verification

## Phase Tracker

| Task | Scope | Status | Dependencies | Changed Surfaces | Verification | Remaining Unverified (External / Target-OS) |
| --- | --- | --- | --- | --- | --- | --- |
| **1A** | Enforce deployment approvals at runner pickup | `done` | `actions`, `service_desk/itil` | `20270102000001_phase1a_deployment_gates.sql`, `deployment_policy.rs`, `itil.rs`, `actions/mod.rs`, `DeploymentGatesPanel.tsx`, `deployment_gate_test.rs` | `deployment_gate_test` (2/2 pass), `DeploymentGatesPanel.test.tsx` (1/1 pass), `clippy` 0 warnings | Live external runner process |
| **1B** | Automatic CI with durable queue & concurrency limits | `done` | 1A | `20270110000000_phase1_delivery_completeness.sql`, `actions/automatic.rs`, `actions/mod.rs`, `main.rs`, `AutomaticCi.tsx`, `phase1_delivery_test.rs` | `phase1b_durable_ci_queue_and_concurrency_limit` pass, `AutomaticCi.test.tsx` pass | Real external `isolated-ci` runner container execution |
| **1C** | Immutable delivery history, multi-installation resolution & customer confirmation | `done` | 1A, 1B | `20270110000000_phase1_delivery_completeness.sql`, `issues/delivery.rs`, `issues/evidence.rs`, `service_desk/portal.rs`, `DeliveryTimeline.tsx`, `IssueEvidence.tsx`, `CustomerPortalPage.tsx` | `phase1c_and_1d_multi_installation_rollback_customer_confirmation_and_three_org_rollout` pass, `DeliveryTimeline.test.tsx` pass | None (local DB + API + UI verified) |
| **1D** | Three-organization rollout, notification preferences & deduplicated outbox | `done` | 1C | `20270110000000_phase1_delivery_completeness.sql`, `issues/evidence.rs`, `IssueEvidence.tsx`, `CustomerPortalPage.tsx`, `serviceDeskApi.ts` | `phase1c_and_1d_*` pass (3 orgs, >30d stale=unknown, preference suppression, `operation_id` dedup) | Live external SMTP provider delivery |
| **2A** | Multi-step automation DAG, approvals, step retries & escalation template | `done` | Existing automations | `20270111000000_phase2_automation_and_incidents.sql`, `workspaces/automations.rs`, `workspaces/mod.rs`, `AutomationStudio.tsx` | `phase2_automation_dag_validation_simulation_and_incident_matching` pass (cycle rejection, template save, step endpoints) | None |
| **2B** | Multi-step simulation, business hours/timezones, diff & redacted CSV export | `done` | 2A | `workspaces/automations.rs`, `AutomationStudio.tsx`, `DeliveryFeatures.test.tsx` | `phase2_*` pass (zero side effects, business-hours branching, CSV export), `DeliveryFeatures.test.tsx` (7/7 pass) | None |
| **2C** | Error-signature & proximity incident matching with privacy isolation | `done` | 1C | `issues/evidence.rs`, `IssueEvidence.tsx`, `RoadmapFollowup.test.tsx` | `incident_matching_precision_and_recall` unit test (>=85% P/R on 12-pair corpus) + `phase2_*` security-level isolation pass | Optional local semantic embedding model |
| **3A** | Workspace AI governance (daily budget, role matrix, retention & purge) | `done` | Existing AI Bot | `20270112000000_phase3_ai_governance_and_forecasts.sql`, `workspaces/ai_bot.rs`, `workspaces/mod.rs` | `phase3_ai_governance_citations_and_specialist_apply` pass (403 role enforcement, budget/retention persistence, purge) | Live external LLM / Ollama quality evaluation |
| **3B** | Specialist drafts, citation validation & idempotent QA/Docs apply | `done` | 3A | `workspaces/ai_bot.rs`, `issues/proposals.rs`, `AssistantReview.tsx` | `phase3_*` pass (`[C99]` citation warning, idempotent QA test-case creation & retry) | Live model prompt benchmarking |
| **3C** | Calibrated P50/P80 forecasting, risk factors, backtest coverage & snapshots | `done` | Existing sprints | `20270112000000_phase3_ai_governance_and_forecasts.sql`, `workspaces/planning.rs`, `PlanningTools.tsx` | `calibrated_forecast_backtest_produces_p50_p80_and_coverage` unit test pass + `DeliveryFeatures.test.tsx` pass | None |
| **4A** | Shared cross-project releases & collaborative planning scenarios | `done` | 3C | `20270113000000_phase4_planning_qa_budgets.sql`, `workspaces/planning.rs`, `workspaces/mod.rs` | `phase4_shared_releases_qa_flaky_retest_and_currency_budgets` pass (private project redaction, stale scenario 409) | None |
| **4B** | Versioned QA test plans, runner provenance & flaky retest queue | `done` | 1A, 1B | `20270113000000_phase4_planning_qa_budgets.sql`, `issues/evidence.rs`, `projects/mod.rs` | `phase4_*` pass (flaky detection, retest queue, test plan revisioning, runner provenance) | None |
| **4C** | Work calendars, explicit currencies/FX rates, project budgets & immutable corrections | `done` | 4A | `20270113000000_phase4_planning_qa_budgets.sql`, `workspaces/planning.rs`, `workspaces/mod.rs` | `phase4_*` pass (refuses silent currency mixing, FX conversion, 80% alert threshold, immutable correction rate lock) | None |
| **5A** | Richer whiteboards (shapes/frames/connectors), snapshots & presence | `done` | Existing whiteboard | `20270114000000_phase5_whiteboard_exchange_offline.sql`, `projects/whiteboard.rs`, `projects/mod.rs`, `Whiteboard.tsx` | `phase5_and_6_*` pass (frame creation, snapshot save/restore, presence heartbeat), `RoadmapFollowup.test.tsx` pass | Multi-browser live WebSocket presence stress test |
| **5B** | Partner exchange mappings, approved attachments & automatic signed HTTP delivery | `done` | Existing exchange | `20270114000000_phase5_whiteboard_exchange_offline.sql`, `issues/exchange.rs`, `routes.rs` | `phase5_and_6_*` pass (field mapping, Ed25519 signed delivery to `/api/v1/exchange/receive/{channel_id}`) | External cross-network TLS delivery |
| **5C** | Incremental offline sync endpoint (issues, docs, tombstones) | `partial` (Web + API verified) | 5A | `20270114000000_phase5_whiteboard_exchange_offline.sql`, `projects/whiteboard.rs`, `projects/mod.rs`, `apps/web/public/offline*` | `phase5_and_6_*` pass (`/offline-sync` permission-checked issues, docs, tombstones); Playwright offline web suite verified earlier | Native desktop/iOS/Android app packaging & device verification require target OS build runners |
| **6A** | Declarative apps (relation fields, custom role-guarded workflows, persisted calculated fields) | `done` | Existing apps | `20270115000000_phase6_apps_and_extensions.sql`, `workspaces/apps.rs` | `phase5_and_6_*` pass (server-evaluated calculated field persistence, custom workflow transition), `RoadmapFollowup.test.tsx` pass | None |
| **6B** | Signed Ed25519 offline extensions, permission-expansion guard & isolated failure auditing | `done` | 6A | `20270115000000_phase6_apps_and_extensions.sql`, `workspaces/extensions.rs`, `ExtensionCatalog.tsx`, `packages/plugin-sdk/` | `phase5_and_6_*` pass (trusted Ed25519 signing key, signed manifest install, 409 permission-expansion guard), `packages/plugin-sdk/index.test.js` (2/2 pass) | Executable third-party process sandbox runtime |

## Final Verification Summary (2027-01-02)

- **Migrations & Schema Parity**:
  - PostgreSQL applied all **72 migrations** cleanly in isolated `kanbrix_test`.
  - `node scripts/generate-mariadb-schema.mjs --check && node scripts/test-mariadb-schema.mjs`: **PASS** — **145 tables across 72 migrations, 0 InnoDB/PG incompatibilities** (static parity verified; live MariaDB runtime migration remains separately validated).
- **Rust (`kanbrix-api`)**:
  - `cargo fmt --all -- --check`: **PASS**
  - `cargo clippy --locked --all-targets -- -D warnings`: **PASS (0 warnings, 0 errors)**
  - Unit tests (`cargo test --locked --lib`): **242 / 242 passed**
  - Integration tests (`cargo test --locked --test integration`): **218 / 218 passed** (including live DAG approval resumption, automatic offline tombstone triggers, and notification retry worker)
- **Web (`apps/web`), MCP (`apps/mcp`) & Plugin SDK (`packages/plugin-sdk`)**:
  - `node --test packages/plugin-sdk/index.test.js`: **2 / 2 passed**
  - `apps/mcp` (`npm test`): **19 / 19 passed**
  - `npm run lint` (`tsc --noEmit && biome lint src`): **280 files checked, 0 errors/warnings**
  - `npm test` (Vitest): **488 / 488 passed** across 91 test files
  - `npm run build` (`tsc && vite build && node scripts/render-home.mjs`): **PASS**
