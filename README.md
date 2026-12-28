<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/wordmark-dark.svg">
    <img src="docs/brand/wordmark.svg" alt="Docket" width="248">
  </picture>
</h1>

[![check](https://img.shields.io/github/actions/workflow/status/daniel-kindl/docket/check.yml?branch=main&label=check)](https://github.com/daniel-kindl/docket/actions/workflows/check.yml)
[![release](https://img.shields.io/github/v/release/daniel-kindl/docket?label=release)](https://github.com/daniel-kindl/docket/releases)
[![image](https://img.shields.io/badge/image-ghcr.io-2496ED?logo=docker&logoColor=white)](https://github.com/daniel-kindl/docket/pkgs/container/docket)
[![MCP](https://img.shields.io/badge/MCP-Streamable_HTTP-0C6A4D)](#connect-an-agent)
[![license](https://img.shields.io/github/license/daniel-kindl/docket)](LICENSE)

**[daniel-kindl.github.io/docket](https://daniel-kindl.github.io/docket/)**

A self-hosted work board for one person and their AI agents.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="website/src/assets/desk-dark-board.webp">
  <img src="website/src/assets/desk-light-board.webp" alt="The board of Docket. Three tasks wait for the owner, and three agents work on others.">
</picture>

You write a task. An agent takes it, does the work, gets it reviewed by another agent and hands it over with the steps to check it. You complete it or send it back. In a project where you allow it, an agent can complete a task that has no pull request.

- **Inbox.** One page with what waits for you: finished work and questions.
- **Agents.** Claude Code, Codex, Antigravity and each other agent with MCP work at the same time. [27 tools](#tools) cover the work, and three [skills](#install-the-skills) say when to use them.
- **Board, list and saved views**, for one project or for all, with filters, sorting, groups and changes to several tasks at once.
- **Plan.** A roadmap of milestones, and a calendar with due dates, finished work and tracked time.
- **Dump.** Ideas as text, links and files, from which you or an agent makes tasks.
- **Pull requests.** Docket shows their state and completes a task when they are merged.
- **Time.** Docket records the time of agents and of waiting by itself, and yours with a timer.
- **Phone.** Each page works on a phone. You can install Docket there and share to it.

## Install it on a home server

You need Docker with Compose, or Podman. The image is for x86-64 and needs no AVX. In these steps, `<version>` is the number of [a release](https://github.com/daniel-kindl/docket/releases), such as `0.1.0`.

1. Make a folder for Docket, and in it the folders for its data, its copies and its secrets:

   ```sh
   mkdir docket && cd docket
   mkdir -m 700 data backup secrets
   curl -O https://raw.githubusercontent.com/daniel-kindl/docket/v<version>/compose.yaml
   ```

2. In `compose.yaml`, set `user` to the output of `id -u` and `id -g`, `DOCKET_ORIGINS` to the addresses under which you open Docket, and your time zone. [Settings](#settings) has the rest.

   With Podman without root, use `podman` and `podman-compose` in the place of `docker` and `docker compose`, and run `export PODMAN_USERNS=keep-id` first. Without it, the container cannot write to your folders.

3. Set your password, and start Docket. Without a [login](#without-a-login), you need no password:

   ```sh
   docker compose run --rm docket set-password
   docker compose up -d
   ```

4. Open one of the addresses, log in and create a project. Then create a key for each agent under **Settings**, and [connect it](#connect-an-agent).

The port is open to your home network, also when a firewall such as `ufw` runs, because Docker goes around it. Plain HTTP sends the password and the keys without encryption.

### Without a login

With `DOCKET_LOGIN: 'off'` in `compose.yaml`, the pages open without a password. Then each device and each program that reaches the port can do all that you can: read each task, complete and delete tasks, and create keys. An agent on your network could accept its own work, and the history would show it as yours. Use this only in a network where you trust each device. It applies to all addresses of `DOCKET_ORIGINS`.

Agents still need a key, because the key says who did what. Docket still refuses requests from other websites.

### HTTPS through Tailscale

With [Tailscale](https://tailscale.com) on the server, your devices reach Docket from everywhere with HTTPS:

```sh
sudo tailscale serve --bg 8420
```

If `ports` in `compose.yaml` names an address, such as `192.0.2.10:8420:8420`, use `http://192.0.2.10:8420` in the place of `8420`.

The first time, Tailscale asks you to turn on HTTPS for your network. The name of the server is then in the public list of certificates. The command prints the address, such as `https://<server>.<network>.ts.net`. Add it to `DOCKET_ORIGINS` and run `docker compose up -d` again. Each address has its own login.

### On the phone

You need the HTTPS address. On Android, open it in Chrome, select **Install and create shortcut** in the menu and then **Install**. Docket is then in the share menu for text, links, images and files. **Share image** in Chrome gives only the address of the image, so share the image itself from your gallery. What you share opens as a new idea, and **Save** puts it into the Dump. A share that you did not save or cancel stays on the phone and opens again with Docket.

### Update

1. Stop Docket, and keep its data as it is now:

   ```sh
   docker compose stop
   cp -a data data-before
   ```

2. Set the new version in `compose.yaml`, and start it:

   ```sh
   docker compose pull
   docker compose up -d
   ```

3. Install the skills in the same version, as [below](#install-the-skills). When all works, delete `data-before`.

Docket updates its database at the start, or stops without a change to it. An older version cannot open the updated database. To go back, put `data-before` in the place of `data` and set the old version again.

## Copies and restore

Once a day, Docket writes a complete copy into the folder of `DOCKET_BACKUP`, while it runs. The first copy comes at the first start, and a missed one at the next start. The old copy stays until the new one is complete, so the disk needs room for two. **Settings > Connections** shows the time of the last copy, or that it failed. The log has the reason, such as `ENOSPC` for a full disk, and Docket tries again after an hour.

- There is one copy. For older ones and for the loss of the disk, let your own backup program save this folder. Set `DOCKET_BACKUP_TIME` to a time before it starts.
- A copy has all your texts, images and files, and the hashes of the password and the keys. Something that you delete stays in it until the next copy.
- The files in `secrets` and `compose.yaml` are not in it.

To restore a copy:

```sh
docker compose stop
mv data data-old
cp -a backup/docket-<time> data
docker compose up -d
```

Log in with the password of the time of the copy, and look for a task that you know. Then delete `data-old`.

To test a copy without a change to the running Docket, start a second one with it, and open <http://localhost:8421>:

```sh
cp -a backup/docket-<time> test-data
docker run --rm -p 127.0.0.1:8421:8420 --user "$(id -u):$(id -g)" -v ./test-data:/data -e DOCKET_ORIGINS=http://localhost:8421 ghcr.io/daniel-kindl/docket:<version>
```

## Run it from the source

You need Node 24 or later.

```sh
npm ci
npm run build
node dist/server/main.js set-password
npm start
```

Open <http://localhost:8420>, log in and create a project. Then create a key for each agent under **Settings**.

## Settings

| Setting                    | Default                  | What                                                                                                                                |
| -------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `DOCKET_DATA`              | `.data`                  | Folder for the database (`docket.db`), the images of tasks (`files`) and the files of the Dump (`idea-files`)                       |
| `DOCKET_LISTEN`            | `127.0.0.1:8420`         | Address and port                                                                                                                    |
| `DOCKET_ORIGINS`           | `http://localhost:8420`  | Each address under which you open Docket, with commas between them. Docket refuses all others                                       |
| `DOCKET_LOGIN`             | `on`                     | `off` opens the pages [without a password](#without-a-login)                                                                        |
| `DOCKET_NTFY_FILE`         | none                     | File with one [ntfy](https://ntfy.sh) address, such as `https://ntfy.sh/<topic>`. Docket then sends a message when a task needs you |
| `DOCKET_GITHUB_TOKEN_FILE` | none                     | File with a GitHub token that can read your pull requests                                                                           |
| `DOCKET_GITHUB_API`        | `https://api.github.com` | Address of the GitHub API                                                                                                           |
| `DOCKET_TIME_ZONE`         | the one of the system    | Time zone of all days and times, such as `Europe/Prague`                                                                            |
| `DOCKET_BACKUP`            | none                     | Folder for the daily copy. It must exist                                                                                            |
| `DOCKET_BACKUP_TIME`       | `03:00`                  | Time of the daily copy                                                                                                              |

The image sets `DOCKET_DATA` to `/data` and `DOCKET_LISTEN` to `0.0.0.0:8420`. Its time zone is UTC until you set one. Put the files for ntfy and GitHub into `secrets`, with read access for `user` only.

A message has only the task ID and a link to the first HTTPS address of `DOCKET_ORIGINS`, which must list one. Anyone who knows the topic can read it, so use a long random one. Docket reads the file when it starts.

## What Docket connects to

Docket makes outgoing connections to GitHub, to the ntfy address and to the pages that you link in the Dump. It reads each linked page once, to show its title.

The reading of a page is limited, because the address can lead anywhere. Docket connects only to public addresses, over `http` or `https` on the standard ports, follows at most 3 redirects and stops after 5 seconds or 1 MB. It sends no cookies and nothing about you, and it uses no proxy. So a link to a computer in your home or Tailscale network gets no title. A device that has a public IPv6 address counts as public. The site of the page sees the public address of your server.

## Connect GitHub

An agent can link the pull requests of its task. Docket reads each one once a minute and shows its state and its checks. When you merge each one with the commit that was handed over, the task is Completed. Docket never writes to GitHub.

1. On GitHub, open **Settings > Developer settings > Personal access tokens > Fine-grained tokens** and create a token for the repositories that you use, with read-only access to **Actions**, **Commit statuses** and **Pull requests**.
2. Save it in a file that only you can read, and start Docket with `DOCKET_GITHUB_TOKEN_FILE`.

Docket reads this file for each query, so you can replace the token without a restart. Without a token, all else works, and an agent names a revision, such as a commit, in place of a pull request.

## Connect an agent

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

### Install the skills

Docket explains itself to each agent. The skills add when to use it and what to do after each error: `docket-work` does a task, `docket-plan` turns a goal into tasks, blockers and a milestone, and `docket-ideas` sorts the Dump and suggests tasks. Install them in the version of your Docket, on each computer with an agent:

```sh
npx skills add daniel-kindl/docket@v<version> --skill docket-work --skill docket-plan --skill docket-ideas --global
```

To update them, run the same command with the new version.

### Tools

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
| `list_projects`     | Returns workspaces, projects, statuses, milestones with progress, labels and views      |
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

## Development

`npm run check` runs each check and test, and `npm run container` builds the image and tests it. [AGENTS.md](AGENTS.md) has the rules and the layout.

## License

Apache-2.0

The font, Mona Sans, has the [SIL Open Font License](src/ui/fonts/OFL.txt).

The logos in `src/ui/logos` are trademarks of Anthropic, OpenAI and Google. The license does not cover them. The file of the Codex logo is from Lobe Icons ([MIT](src/ui/logos/LICENSE-lobe-icons.txt)).
