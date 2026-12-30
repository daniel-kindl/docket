# Changes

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
