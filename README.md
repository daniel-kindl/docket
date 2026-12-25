# Docket

A self-hosted work board for one person and their AI agents.

You write a task. An agent takes it, does the work, gets it reviewed by another agent and hands it over with the steps to check it. You complete it or send it back.

Docket is in development. This version has projects, tasks with comments, images, pull requests and tracked time, the agent flow for several agents at the same time, questions to you, and keys. [The plan](docs/plan.md) shows what comes next. There is no release and no container image yet.

## Run it

You need Node 24 or later.

```sh
npm ci
npm run build
node dist/server/main.js set-password
npm start
```

Open <http://localhost:8420>, log in and create a project. Then create a key for each agent under **Keys**.

| Setting                    | Default                  | What                                                                                                                                |
| -------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `DOCKET_DATA`              | `.data`                  | Folder for the database and the images                                                                                              |
| `DOCKET_LISTEN`            | `127.0.0.1:8420`         | Address and port                                                                                                                    |
| `DOCKET_ORIGINS`           | `http://localhost:8420`  | Each address under which you open Docket, with commas between them. Docket refuses all others                                       |
| `DOCKET_NTFY_FILE`         | none                     | File with one [ntfy](https://ntfy.sh) address, such as `https://ntfy.sh/<topic>`. Docket then sends a message when a task needs you |
| `DOCKET_GITHUB_TOKEN_FILE` | none                     | File with a GitHub token that can read your pull requests                                                                           |
| `DOCKET_GITHUB_API`        | `https://api.github.com` | Address of the GitHub API                                                                                                           |
| `DOCKET_TIME_ZONE`         | the one of the system    | Time zone of all days and times, such as `Europe/Prague`                                                                            |

A message has only the task ID and a link to the first HTTPS address of `DOCKET_ORIGINS`, which must list one. Anyone who knows the topic can read it, so use a long random one. Docket reads the file when it starts.

## Connect GitHub

An agent can link the pull requests of its task. Docket reads each one once a minute and shows its state and its checks. When you merge each one with the commit that was handed over, the task is Completed. Docket never writes to GitHub.

1. On GitHub, open **Settings > Developer settings > Personal access tokens > Fine-grained tokens** and create a token for the repositories that you use, with read-only access to **Actions**, **Commit statuses** and **Pull requests**.
2. Save it in a file that only you can read, and start Docket with `DOCKET_GITHUB_TOKEN_FILE`.

Docket reads this file for each query, so you can replace the token without a restart. Without a token, all else works, and an agent names a revision, such as a commit, in place of a pull request.

## Connect an agent

Docket is an MCP server with Streamable HTTP at `/mcp`. An agent sends its key as a bearer token. For Claude Code:

```sh
claude mcp add --transport http docket http://localhost:8420/mcp --header "Authorization: Bearer <key>"
```

Then ask: "Take the next task from Docket and finish it."

| Tool                | What                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------- |
| `next_task`         | Claims the first Ready task: your replies first, then priority, due date and age          |
| `start_task`        | Claims a named task, or takes over one whose agent was silent for two hours               |
| `log_progress`      | Saves a note for the next agent, ticks checklist items and keeps the claim                |
| `release_task`      | Gives a task back with a note                                                             |
| `move_task`         | Moves a task from Backlog to Ready or back, or reopens a finished one with a reason       |
| `get_task`          | Reads a task with its last submission and review, and the rest of a long answer           |
| `create_tasks`      | Adds tasks to Backlog, where they wait. Tasks of one call can block each other            |
| `update_task`       | Changes the text, checklist, priority, due date, labels, links, blockers or pull requests |
| `submit_for_review` | Hands in pull requests or an exact revision                                               |
| `record_review`     | Saves the review by another agent                                                         |
| `finish_task`       | Hands the approved work over to you, if its pull requests are ready                       |
| `ask_owner`         | Asks you a question. The task waits for your answer                                       |
| `cancel_task`       | Cancels a task with a reason. You can reopen it                                           |
| `comment`           | Comments on a task                                                                        |
| `prepare_upload`    | Returns a one-time address for one image of up to 25 MB                                   |
| `report_time`       | Returns the minutes of a period for each project and task                                 |
| `get_file`          | Shows a small version of an image and returns a one-time address for the original         |

A one-time address works once, for ten minutes, without the key. Whoever has it can use it.

## Development

`npm run check` runs each check and test. [AGENTS.md](AGENTS.md) has the rules and the layout.

## License

Apache-2.0
