# Self-host Kanbrix with Docker Compose

Run a self-hosted, non-commercial issue tracker on your own server. Kanbrix gives your team Kanban boards, sprint planning, configurable workflows, and Jira import.

## Start the app

Install Git and Docker with Compose, then run these commands on the machine you want to use for evaluation.

```sh
git clone https://github.com/toozuuu/kanbrix.git
cd kanbrix
docker compose up --build --wait
```

Open [Kanbrix on localhost](http://localhost:5173) from the computer running Docker. If the site is unavailable, try [the IPv4 loopback address](http://127.0.0.1:5173), run `docker compose ps`, and check the [API readiness endpoint](http://localhost:8080/ready).

## Create a project

1. Register an account. Kanbrix creates a workspace for you.
2. On the first dashboard, create a project, import from Jira, or load a sample project to explore a populated board.
3. Open the board, create an issue, and move it to the next workflow column. Use **List view** for a compact layout, or choose a ticket’s status to move it without dragging.

When you are ready to bring in existing work, follow the [Jira import guide](IMPORT-FROM-JIRA.md).

## Deploy for your team

Use the production Compose file behind an HTTPS reverse proxy. Set `SITE_URL` to the public origin and configure a database password before starting the stack. Back up both PostgreSQL and the local uploads volume. [Production deployment instructions](https://github.com/toozuuu/kanbrix/blob/main/docs/DEPLOYMENT.md)
