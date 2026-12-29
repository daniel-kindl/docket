# Connect an agent

Docket is an MCP server with Streamable HTTP at `/mcp`. An agent sends its key as a bearer token. Use the address under which the computer of the agent reaches Docket.

Claude Code:

```sh
claude mcp add --scope user --transport http docket http://localhost:8420/mcp --header "Authorization: Bearer <key>"
```

Codex reads the key from an environment variable, which must be set each time that it starts:

```sh
codex mcp add docket --url http://localhost:8420/mcp --bearer-token-env-var DOCKET_KEY
```

Antigravity, in `~/.gemini/config/mcp_config.json`:

```json
{
  "mcpServers": {
    "docket": {
      "serverUrl": "http://localhost:8420/mcp",
      "headers": { "Authorization": "Bearer <key>" }
    }
  }
}
```

Then ask: "Take the next task from Docket and finish it."

## Install the skills

Docket explains itself to each agent. The skills add when to use it and what to do after each error: `docket-work` does a task, `docket-plan` turns a goal into tasks, blockers and a milestone, and `docket-ideas` sorts the Dump and suggests tasks. Install them in the version of your Docket, on each computer with an agent:

```sh
npx skills add daniel-kindl/docket@v<version> --skill docket-work --skill docket-plan --skill docket-ideas --global
```

To update them, run the same command with the new version.

## Tools

| Tool                | What                                                                                    |
| ------------------- | --------------------------------------------------------------------------------------- |
| `next_task`         | Claims the first Ready task: your replies first, then priority, due date and age        |
| `find`              | Lists tasks, milestones and Dump items by words or a task ID, and tasks by filters      |
| `start_task`        | Claims a named task, or takes over one whose agent was silent for two hours             |
| `log_progress`      | Saves a note for the next agent, ticks checklist items and keeps the claim              |
| `release_task`      | Gives a task back with a note                                                           |
| `move_task`         | Moves a task between Backlog and Ready, reopens one with a reason, or completes one     |
| `get_task`          | Reads a task with its last submission and review, and the rest of a long answer         |
| `create_tasks`      | Adds tasks to Backlog, where they wait. Tasks of one call can block each other          |
| `update_task`       | Changes text, checklist, priority, status, milestone, due, labels, links, blockers, PRs |
| `submit_for_review` | Hands in pull requests or an exact revision                                             |
| `record_review`     | Saves the review by another agent                                                       |
| `finish_task`       | Hands the approved work over to you, if its pull requests are ready                     |
| `ask_owner`         | Asks you a question. The task waits for your answer                                     |
| `cancel_task`       | Cancels a task with a reason. You can reopen it                                         |
| `comment`           | Comments on a task                                                                      |
| `prepare_upload`    | Returns a one-time address for one image of a task, or one file of the Dump             |
| `list_projects`     | Returns workspaces, projects, statuses, milestones, labels, views, and Docket's version |
| `save_project`      | Creates or edits a project: name, repository, rules for agents, place, archive          |
| `save_workspace`    | Creates or edits a workspace                                                            |
| `save_status`       | Adds, renames or orders a status of a project. Only you remove one                      |
| `save_view`         | Saves a filter, a sort order, a layout and a grouping as a view. Only you delete one    |
| `save_milestone`    | Creates or edits a milestone with a target date or Now, Next or Later. You delete one   |
| `report_time`       | Returns the minutes of a period for each project and task                               |
| `get_file`          | Returns a one-time address for an image or a file, and shows an image small             |
| `get_idea`          | Reads an item of the Dump with its versions, files, tags, notes and relations           |
| `save_idea`         | Adds an item of the Dump, or edits, archives or restores one. Only you delete one       |
| `annotate_idea`     | Adds tags, a note and relations to an item of the Dump                                  |

A one-time address works once, for ten minutes, without the key. Whoever has it can use it.
