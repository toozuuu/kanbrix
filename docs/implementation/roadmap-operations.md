# Trying the Kanbrix delivery changes

Use an isolated installation, a new workspace and synthetic users. Use a disposable database ending in `_test` for integration tests. Keep outbound email and external webhooks disabled unless a local test receiver is available.

## Install and recover

1. Save a consistent PostgreSQL backup and retain the prior API and web images. Keep the existing repositories, uploads and application encryption settings together with that backup.
2. Apply migrations through `20270109000000_execution_evidence.sql` using the normal startup migrator. Eight migrations follow the earlier service workflow migration. An unpublished collision was corrected by numbering deployment gates `20270102000001`. If an experimental database already recorded a different migration at `20270102000000`, inspect its SQLx checksums before upgrading. Rebuild disposable fixtures or reconcile a restored copy rather than editing a live ledger.
3. Deploy matching API and web versions. Automatic CI, partner exchange and extensions need explicit configuration. New request records can contain customer information. Limit database backups and exchange key access to trusted administrators.
4. To stop rollout, pause rules, disable workflow execution and extensions, revoke channels and turn off the AI bot. Use the paired backup and prior images for a full rollback. Restoring a database can lose newer writes and cannot recall already exported messages.
5. The generated MariaDB file describes the schema. PostgreSQL is the runtime exercised here. PostgreSQL-specific JSON, lateral joins and worker statements need separate bridge validation.

## Try a rollout

- Under **Code → Actions → Runs**, configure a disposable, isolated build runner and enable Automatic CI. The `isolated-ci` label selects only automatic jobs. Configure process isolation outside Kanbrix. Set the source branch to `patch*` and the path to `src`. Open a pull request changing that directory. A matching push and PR share a run for the same branch, SHA and workflow revision.
- Create a change and open **Test coverage** in its issue panel. Add manual cases or import a JUnit report. Use the exact commit SHA as the build. Enable checks on the target environment and add `qa/requirements` alongside ordinary CI contexts. The linked change needs at least one case and the latest result for each case at that SHA must pass. Manual commit statuses cannot substitute for case history. Each report commits in one transaction. Retry the identical report and build after an interruption. A conflicting result rolls back the entire import. Remove sensitive failure messages before importing.
- Open **Related incidents** to group similar reports or dismiss a pair. This ranks visible tickets in the same project by normalized title overlap, shared component and release. Use Review dismissed to restore a pair or Ungroup to remove a grouping. It does not merge conversations. Only project editors who can access both tickets can save decisions.
- Use three separate portal requests in three customer organizations. For each, open **Customer installations**. Record a product, environment, release line, installed version and fix version. Record the first as verified with matching versions, the second as fix available and the third with an observation more than 30 days old. The current third state is unknown.
- For automatic closure, enable the resolution rule before submitting a matching report. The issue must have a customer organization and the project needs a Done status. The rule skips merge closure. An administrator must approve an update for the same production organization, product and release line. A new verified fix moves the ticket to Done. A subsequent approved rollback can restore its earlier status. Disabling the policy restores the merge behavior for future merges. Reports do not retroactively close tickets.
- The portal shows only the latest approved production report per product and release line for the request’s organization. A newer internal report hides the older public state. The private ticket timeline includes associated PRs, checks, jobs, non-private project package versions, the assigned project release and approved installation observations. Installation history is separate from build and deployment evidence.

Offline report example for **Import offline report** follows. Replace the organization ID and observation time. Generate one operation UUID per distinct observation and reuse it for retries. Imports are always internal.

```json
{
  "organization_id": "30c27ec6-4146-487a-8fab-811421cfbf52",
  "operation_id": "00b53727-bf4f-4fa8-b78d-31f2a0f78135",
  "product": "Console",
  "environment": "production",
  "release_line": "2.x",
  "installed": "2.3.2",
  "fixed_version": "2.3.3",
  "outcome": "fix available",
  "observed_at": "2026-01-01T10:00:00Z"
}
```

## Automations and AI

- In workspace automation settings, create a paused rule, choose all or any conditions and optionally delay by up to 43,200 minutes. Use **Edit, compare and restore versions** to load an old definition, edit JSON, compare against a controlled sample, then publish. Preview evaluates a definition without delivering the action. It cannot simulate a complete work calendar or arbitrary workflow graph. Saving paused suspends that rule. A changed rule invalidates timers from older versions.
- For a local-only deployment set `KANBRIX_AI_LOCAL_ONLY=true` on the API. Choose **Ollama · local only** and an installed model. The only configured local address is `http://127.0.0.1:11434/v1` inside the API network namespace. A host Ollama process is not automatically reachable from a container. Local calls have no bearer key, proxy or redirects. No hosted fallback is attempted. Changing endpoints clears the old saved credential unless a replacement is supplied.
- Optional `KANBRIX_AI_DAILY_REQUESTS` limits attempted model calls per workspace per UTC day. An unset budget imposes no daily count. Zero blocks requests. Redaction covers common tokens and email-like strings and is not a comprehensive data-loss prevention filter. Review the content before configuring a remote provider.
- Open **Assistant review** for a specialist draft or type one manually. Approval applies only to the current revision. Editing invalidates approval. An administrator can apply it as one internal note. No PR, deployment, external message or document is automatically created. This review workflow is separate from the existing direct bot tools.
- In **Partner exchange**, administrators create one channel on each ticket. Compare the public keys over a trusted channel, then pair them. Sign an explicit public summary, copy the outgoing package to the partner's incoming field and verify it. Use numbered reply, status and acknowledgment messages in order. Only the entered content travels. Revocation clears the local signing key and prevents new messages on that channel. Previously exported copies and historical messages remain. There is no background delivery or remote deletion.

## Portfolio tools

- **Scenarios & forecasts** uses the median item count from up to eight completed sprints with visible items. Fewer than three sprints or zero typical throughput yields unknown. New sprint completions capture item status before moving unfinished work. Legacy sprints without snapshots use current state. Choose a target date and tickets across projects. Enable dependency moves to push visible successors forward by at least one calendar day. Inspect the dates before applying. Cycles block automatic moves. Applying a stale batch rejects all moves.
- **Resources & costs** is for administrators. Allocate 60% and 50% on a weekday and check the ten percentage-point overload. Leave decreases availability. The current model uses Monday–Friday, eight hours per day and US dollars. Approving a timesheet retains its hourly rate. No shared holiday calendar or editable budget ledger is included.
- **Whiteboard** provides project notes, coordinate edits, keyboard-accessible single and batch conversion and polling every five seconds. If a conversion fails, successful items stay converted and later notes stay selected. Pending notes use browser local storage partitioned by account and project. A stale revision offers a comparison. Explicit logout clears that account's pending notes. Avoid shared browsers for sensitive drafts. The offline queue requires reopening the authenticated board for sync. It does not provide a complete offline startup or native application.
- **Applications** lets an admin pick Procurement, Inventory, HR onboarding or CRM, customize field types and preview compatibility. Publish Procurement, submit a purchase, approve it and receive it. Receiving creates one linked CMDB asset using only the item name. Restricted values are write-only for ordinary requesters and readable by administrators. Earlier schemas can be loaded as drafts. Incompatible publication is blocked until records are migrated.
- **Extensions** accepts exact server-catalog manifests. Inspect and install Release Health v1, enable and run it, then upgrade to v2 for an overdue count. Rollback restores the prior manifest disabled. Local Notify stores a test receipt without external delivery. Uninstall retains receipts. This catalog accepts neither executable third-party code nor arbitrary URLs.

## Offline planning

Open Portfolio → Offline on HTTPS or localhost. Save a copy while connected, then test a reload without a network connection. The browser caches the editor shell and encrypts the local project copy with your passphrase. Keep the passphrase safe. Losing it requires discarding the copy and its unsynced work. A copy covers up to 200 open issues and 600 KB. Review up to 100 due date changes before syncing. Resolve conflicts against current server values. Comment drafts stay on the device. Forget the copy before leaving a shared device. Revocation can only be detected when connected.

## Repeat the acceptance tests

From the repository root with Docker and PowerShell 7, build the local PostgreSQL image with `docker build -t kanbrix-postgres:latest -f deploy/Dockerfile.service .` if needed. Run `pwsh -NoProfile -File scripts/test-roadmap.ps1`. Supply `-ApiImage <tag>` to reuse a current local API image. The test also uses node:24-alpine. The script starts temporary containers without external networking or published ports and creates separate databases for two API instances. It sends signed packets through their HTTP endpoints, tests replay, ordering and revocation, and uses a loopback model stub for failure and budget checks. It also checks automated comment authorship and nonmember targeting.

Run `node --test packages/plugin-sdk/index.test.js` to validate the reference manifests. The SDK describes catalog manifests. It cannot grant permissions or install executable code.

## Verification limits

The fixtures use Git, HTTP handlers, temporary PostgreSQL and simulated runner completion. Real builds on external runners, production deployments, native devices, automatic partner transport, live model quality, email delivery, customer installations and executable third-party plugins remain unverified. See [the delivery tracker](kanbrix-delivery.md).

## Reviewing saved evidence

- Open a ticket’s Delivery timeline. Select a pull request or job to navigate to its repository and review the exact pull request or run in the current workspace.
- In the automation editor, choose an execution marked Saved fields. Its sample reflects the worker inputs at evaluation time. Older logs retain only their clock and trigger. No ticket body or title is stored in this sample.
- Generate a specialist draft to inspect the supplied ticket revision and public comment labels. Review missing evidence before saving. Specialist drafts cannot post directly. Removing the author’s access blocks application of an approved draft.
- Under Applications, select a record state to filter the most recent 200 accessible records. Choose two numeric fields and one arithmetic operation to sum calculated values. Only visible fields from the selected version participate. The calculation is temporary.
- Under Extensions, expand Recent extension activity to see the last 100 successful actions. The limit is 60 runs per workspace and extension in a rolling minute. The history omits message contents. Uninstall retains these audit rows.
