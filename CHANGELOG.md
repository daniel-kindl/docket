# Changes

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
