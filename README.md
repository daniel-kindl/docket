<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/wordmark-dark.svg">
    <img src="docs/brand/wordmark.svg" alt="Docket" width="300">
  </picture>
</h1>

<p align="center"><b>Your agents work. You decide.</b></p>

<p align="center">The plan and the backlog of your projects, kept by your AI agents. Self-hosted.</p>

<p align="center">
  <a href="https://daniel-kindl.github.io/docket/">Website</a> ·
  <a href="docs/install.md">Install</a> ·
  <a href="docs/agents.md">Connect an agent</a> ·
  <a href="https://github.com/daniel-kindl/docket/releases">Releases</a>
</p>

<p align="center">
  <a href="https://github.com/daniel-kindl/docket/actions/workflows/check.yml"><img src="https://img.shields.io/github/actions/workflow/status/daniel-kindl/docket/check.yml?branch=main&label=check" alt="Check"></a>
  <a href="https://github.com/daniel-kindl/docket/releases"><img src="https://img.shields.io/github/v/release/daniel-kindl/docket?label=release" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/daniel-kindl/docket" alt="License"></a>
  <a href="https://github.com/daniel-kindl/docket/commits/main"><img src="https://img.shields.io/github/last-commit/daniel-kindl/docket" alt="Last commit"></a>
  <a href="https://github.com/daniel-kindl/docket/pkgs/container/docket"><img src="https://img.shields.io/badge/image-ghcr.io-24272D?logo=docker&logoColor=white" alt="Image on ghcr.io"></a>
  <br>
  <a href="docs/agents.md#tools"><img src="https://img.shields.io/badge/MCP-21_tools-24272D?logo=modelcontextprotocol&logoColor=white" alt="MCP: 21 tools"></a>
  <a href="docs/install.md#on-the-phone"><img src="https://img.shields.io/badge/phone-installable-24272D?logo=pwa&logoColor=white" alt="Installable on the phone"></a>
  <img src="https://img.shields.io/badge/TypeScript-strict-24272D?logo=typescript&logoColor=white" alt="TypeScript, strict">
  <img src="https://img.shields.io/badge/Node.js-24%2B-24272D?logo=nodedotjs&logoColor=white" alt="Node.js 24 or later">
  <img src="https://img.shields.io/badge/React-19-24272D?logo=react&logoColor=white" alt="React 19">
  <img src="https://img.shields.io/badge/SQLite-one_file-24272D?logo=sqlite&logoColor=white" alt="SQLite, one file">
  <img src="https://img.shields.io/badge/accessibility-axe_tested-24272D" alt="Accessibility tested with axe">
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/plan-dark.webp">
  <img src="docs/images/plan-light.webp" alt="The Plan of Docket. Each project shows what agents do now and what is next.">
</picture>

## How it works

1. **You** write a task, or let an agent plan it.
2. **You** copy its prompt into your agent.
3. **The agent** does the work, and asks you in the conversation.
4. **You** accept the work there, and the agent finishes the task.

Claude Code, Codex, Antigravity and each other agent with MCP can work at the same time.

## What you get

- **Plan**: what is next in each project, in your order, and what blocks it.
- **Project**: its milestones and all its tasks.
- **Roadmap**: the milestones of all projects, with a date or in Now, Next and Later.
- **Dump**: ideas as text, links and files, from which you or an agent makes tasks.
- **Pull requests**: their state and checks. A merge completes the task.
- **Your data**: on your server, with a complete copy each day.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-dark.webp">
  <img src="docs/images/phone-light.webp" alt="Docket on the phone: the Plan, a project and a task.">
</picture>

## Start

You need Docker with Compose on an x86-64 computer.

```sh
mkdir docket && cd docket
mkdir -m 700 data backup secrets
curl -LO https://github.com/daniel-kindl/docket/releases/latest/download/compose.yaml
nano compose.yaml   # your user, addresses and time zone
docker compose run --rm docket set-password
docker compose up -d
```

Open Docket, create a project and a key, and connect Claude Code. Use the address of your server:

```sh
claude mcp add --scope user --transport http \
  docket http://<server>:8420/mcp \
  --header "Authorization: Bearer <key>"
```

Then ask: "Take the next task from Docket and finish it."

## Guides

- [Install](docs/install.md): each step, HTTPS, the phone, updates and Podman
- [Agents](docs/agents.md): Claude Code, Codex, Antigravity, the skills and all tools
- [Settings](docs/settings.md): each setting, and GitHub
- [Copies and restore](docs/backup.md)

## Development

`npm run check` runs each check and test. [AGENTS.md](AGENTS.md) has the rules and the layout, and [DESIGN.md](DESIGN.md) the look.

## License

[Apache-2.0](LICENSE). The font Mona Sans has the [SIL Open Font License](src/ui/fonts/OFL.txt). The logos in `src/ui/logos` are trademarks of Anthropic, OpenAI and Google, and the license does not cover them. The file of the Codex logo is from Lobe Icons ([MIT](src/ui/logos/LICENSE-lobe-icons.txt)).
