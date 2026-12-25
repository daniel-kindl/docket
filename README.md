# Docket

A self-hosted work board for one person and their AI agents.

You write a task. An agent takes it, does the work, gets it reviewed by another agent and hands it over with the steps to check it. You complete it.

Docket is in development. This version has projects, tasks, the agent flow for several agents at the same time, and keys. [The plan](docs/plan.md) shows what comes next. There is no release and no container image yet.

## Run it

You need Node 24 or later.

```sh
npm ci
npm run build
node dist/server/main.js set-password
npm start
```

Open <http://localhost:8420>, log in and create a project. Then create a key for each agent under **Keys**.

| Setting          | Default                 | What                                                                                          |
| ---------------- | ----------------------- | --------------------------------------------------------------------------------------------- |
| `DOCKET_DATA`    | `.data`                 | Folder for all data                                                                           |
| `DOCKET_LISTEN`  | `127.0.0.1:8420`        | Address and port                                                                              |
| `DOCKET_ORIGINS` | `http://localhost:8420` | Each address under which you open Docket, with commas between them. Docket refuses all others |

## Connect an agent

Docket is an MCP server with Streamable HTTP at `/mcp`. An agent sends its key as a bearer token. For Claude Code:

```sh
claude mcp add --transport http docket http://localhost:8420/mcp --header "Authorization: Bearer <key>"
```

Then ask: "Take the next task from Docket and finish it."

| Tool                | What                                                                        |
| ------------------- | --------------------------------------------------------------------------- |
| `next_task`         | Claims the first Ready task by priority, due date and age                   |
| `start_task`        | Claims a named task, or takes over one whose agent was silent for two hours |
| `log_progress`      | Saves a note for the next agent and keeps the claim                         |
| `release_task`      | Gives a task back with a note                                               |
| `move_task`         | Moves a task from Backlog to Ready or back                                  |
| `get_task`          | Reads a task with its last submission and review                            |
| `create_tasks`      | Adds tasks to Backlog, where they wait                                      |
| `submit_for_review` | Hands in an exact revision                                                  |
| `record_review`     | Saves the review by another agent                                           |
| `finish_task`       | Hands the approved work over to you                                         |

## Development

`npm run check` runs each check and test. [AGENTS.md](AGENTS.md) has the rules and the layout.

## License

Apache-2.0
