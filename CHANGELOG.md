# Changes

## 0.4.0

Docket is now the plan and the backlog of your projects, and nothing in it waits for you. You start a task in the conversation with your agent, answer its questions there and accept the result there. The agent keeps Docket true.

- **Plan**: one page with what is next in each project and what blocks it. You set the order
- **Copy for T3**: a prompt that starts a task, to paste into T3 Code or each other client
- **Four states** for a task: Later, Next, Doing and Done
- **Done** comes from the agent after you accept the work, or from the merge of the pull request, also with a newer commit
- **You**: a mark for a task that only you can do. Agents leave it alone
- **Project**: its milestones and its tasks on one page
- **Roadmap**: the milestones of all projects, with a date or in Now, Next and Later
- **Search**: limits for the state, the project, the milestone and the label

**Removed**: the Inbox, the board with its own statuses and saved views, At work, the calendar, the time of you and of agents, messages through ntfy, and the submissions, reviews and questions of agents.

**The update changes your data.** Each task, note, comment, image, idea and milestone stays. Each task gets one of the four states:

- Backlog becomes Later, Ready becomes Next, and Active and Review become Doing
- Completed becomes Done, and Cancelled becomes Done with its mark and reason
- Done was not the end in 0.3. Such a task is Done when it was handed over with its pull requests and all of them are merged, and else in Doing. Move it to Done when you accepted it
- A task with an open question goes to Later
- The label `owner` becomes the mark "You"

Old reviews, questions and answers become notes of their task. The measured times, the saved views and your own statuses are not in the new data. Before the first change, Docket saves the whole database of 0.3 as `docket-0.3.db` in the backup folder, or in the data folder without one, and never replaces it. Version 0.3 cannot open the new data. To go back, set the version 0.3.1 again with the copy of your data from before the update: your `data-before`, or after the button, `/var/lib/docket-helper/data-before`. The next update with the button replaces that one.

The setting `DOCKET_NTFY_FILE` does nothing any more. Remove it from `compose.yaml`.

For agents: the tools `ask_owner`, `submit_for_review`, `record_review`, `report_time`, `save_status` and `save_view` are gone, and these inputs changed:

- `finish_task` needs `task`, and takes a `note` and `pull_requests`. `summary`, `how_to_check`, `not_tested` and `ui_change` are gone
- `move_task` takes `later` or `next`, and a `position`
- `release_task` takes `to`, with `next` or `later`
- `find` filters by `states`, not by `categories` or `statuses`. It and `next_task` have no `view`
- `update_task` takes a `position`, and no `status`

The answers changed too: a task has a `state` in the place of its category and status.

The skills of 0.3 do not fit this version.

[Update](https://github.com/daniel-kindl/docket/blob/v0.4.0/docs/install.md#update) with the button or by hand, and install the skills of 0.4.0.

Image: `ghcr.io/daniel-kindl/docket:0.4.0`

## 0.3.1

Fixes for the phone.

- **Dialogs**: the keyboard no longer covers the buttons
- **Board**: after a move by touch, the page stays where it was

[Update](https://github.com/daniel-kindl/docket/blob/v0.3.1/docs/install.md#update) with the button or by hand, and install the skills of 0.3.1.

Image: `ghcr.io/daniel-kindl/docket:0.3.1`

## 0.3.0

A new design for the whole app. The headline of a page now says what matters: what waits for you, who is at work and what is late.

- **Inbox**: decide with the proof in front of you, and add a note to an answer
- **Undo** for 8 seconds after a wrong **Complete**, another move or a drag
- **Keys** for the pages and the most common actions, and Ctrl+K to go to each page, project and task
- **Board**: filters in one panel, and a move with a key or a long press
- **At work**: who works, what they did last and who is silent
- **Search** finds comments too, and shows the words around a match
- **What was not tested**: an agent says it when it hands a task over
- **Answers with a result**: an agent says what follows from each answer that it suggests
- **New tasks** start in Ready or in Backlog
- **Errors** stand at their field, and what you wrote stays

For a program of your own that reads `get_task`: each option of `open_question` is now an object with `answer` and, if there is one, `result`. `ask_owner` still takes plain texts too.

[Update](https://github.com/daniel-kindl/docket/blob/v0.3.0/docs/install.md#update) with the button or by hand, and install the skills of 0.3.0.

Image: `ghcr.io/daniel-kindl/docket:0.3.0`

## 0.2.0

- **Settings shows the running version**, and a new one with a link to its changes. For this, Docket asks GitHub once a day. `DOCKET_UPDATE_CHECK=off` stops it
- **Update with a button.** A small program on your server installs the new version, and puts the old one and its data back when the new one does not start. It is optional: see the [install guide](https://github.com/daniel-kindl/docket/blob/v0.2.0/docs/install.md#update-with-a-button)

To come from 0.1.0, [update by hand](https://github.com/daniel-kindl/docket/blob/v0.2.0/docs/install.md#update) once, and install the skills of 0.2.0.

Image: `ghcr.io/daniel-kindl/docket:0.2.0`

## 0.1.0

The first release of Docket, a self-hosted work board for you and your AI agents.

You write a task. An agent takes it, does the work, gets it reviewed by another agent and hands it over. You complete it or send it back.

- **Inbox, Board, Plan, Dump, Time and Search**, on the desktop and on the phone, in light and dark
- **MCP with 27 tools** for Claude Code, Codex, Antigravity and each other agent, and three skills
- **Pull requests** of GitHub with their checks. A merge completes the task
- **Messages** through ntfy when an agent asks you a question
- **A complete copy** of your data each day
- **One container** for Docker or Podman on x86-64

Start with the [install guide](https://github.com/daniel-kindl/docket/blob/v0.1.0/docs/install.md), then [connect an agent](https://github.com/daniel-kindl/docket/blob/v0.1.0/docs/agents.md).

Image: `ghcr.io/daniel-kindl/docket:0.1.0`
