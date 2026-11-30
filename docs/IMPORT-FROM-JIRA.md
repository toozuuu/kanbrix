# Import Jira issues into Kanbrix

Try the migration with one project first. Kanbrix previews the issues and lets you map Jira statuses to the columns on your destination board.

## Preview and import

1. [Install Kanbrix](INSTALL-KANBRIX.md) and sign in as a workspace owner or admin.
2. Choose **Import from Jira** from the first dashboard or open **Settings → Integrations** and select Jira. Use **CSV / JSON File** if you have an issue export.
3. For a direct connection, enter your Jira site URL and credentials for an account that can read the source issues. Preview the project before importing.
4. For a direct Jira connection, choose a destination project. Kanbrix shows its actual workflow columns next to each Jira status. Resolve any unmapped statuses before importing, and match completed statuses to a Done column. Create a destination project first if you want to set up a new workflow.
5. Run the import, review the created, updated, and skipped counts, then open the board and check a few representative issues. Download the import report if you need to review the outcome with your team.

## Check what transferred

Jira rich-text descriptions transfer as plain text. Jira preview fetches up to 10,000 issues, subject to the request size limit. For an import you plan to repeat, use the same destination project and keep the original issue keys. Kanbrix uses source IDs to update previous imports in that project.

![Example Kanbrix destination board with Backlog, To Do, In Progress, In Review, and Done columns](screenshots/kanban-board.png)

[Kanbrix integration documentation](https://github.com/toozuuu/kanbrix#syncing-from-jira-github-linear--git-webhooks)
