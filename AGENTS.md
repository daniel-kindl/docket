# AGENTS.md

Docket is a self-hosted work board for one owner and their AI agents. Agents use it over MCP. The owner uses the web UI.

- [SPEC.md](SPEC.md): what Docket must do. The IDs, such as AC-010, are in the tests.
- [docs/plan.md](docs/plan.md): the slices and their order.
- [PRODUCT.md](PRODUCT.md) and [DESIGN.md](DESIGN.md): the approved design.

## Rules

- **Zero findings.** Each check ends with no error, no warning and no hint. This includes the build, the browser console and Node deprecations. Fix the cause. Suppress a finding only for one line, with the reason next to it.
- **The UI is only a renderer.** Each feature works through the API without the UI. The server decides everything that a page shows: ages, steps, activity, counts and the actions that are allowed now. The UI draws the answer, formats dates and durations, and sends inputs as they are.
- **So test without the browser.** Prove behavior in `test/acceptance` over HTTP and MCP. Use `test/browser` only for what needs a browser: rendering, keyboard, accessibility and hostile text.
- **Keep each browser test short.** A test has 30 seconds, and the machine of CI is slower than yours. Check one theme and one width in each test, not all in a loop. No test may block its own process for seconds.
- One rules module (`src/server/rules.ts`) and one set of schemas (`src/shared/schemas.ts`) serve MCP and the web API.
- An agent has a key and uses MCP. The owner has a session and uses the web API. With `DOCKET_LOGIN=off`, the owner needs no session. Neither works in the place of the other. Agents and the owner move tasks to Ready. The owner completes them, and so does a merge (R-028). An agent completes one only in a project where the owner allows it. This is the rule of 0.3: slice 47 of [docs/plan.md](docs/plan.md) replaces it with R-025.
- The log names who did what and never contains the text of a task, a password, a key, a `claim_id`, a one-time address, a file name, a linked address or its title, the ntfy address or the GitHub token.
- **One version.** `package.json`, `compose.yaml` and each skill have the same one. The check fails when they do not. Only the release workflow makes the tag `v<version>`.
- The repository is public. Never add a home address, a host name, a token, an email address or a real task. Test data is invented.

## Layout

| Path                                     | What                                                                                                                                                                         |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/server/main.ts`                     | Commands `serve` and `set-password`                                                                                                                                          |
| `src/server/rules.ts`                    | Each change of a task, in a transaction                                                                                                                                      |
| `src/server/projects.ts`                 | Workspaces and projects, a part of the rules                                                                                                                                 |
| `src/server/statuses.ts`                 | The statuses of a project, a part of the rules                                                                                                                               |
| `src/server/milestones.ts`               | The milestones of a project and their progress, a part of the rules                                                                                                          |
| `src/server/views.ts`                    | The saved views, a part of the rules                                                                                                                                         |
| `src/server/ideas.ts`                    | The Dump, a part of the rules                                                                                                                                                |
| `src/server/content.ts`                  | What an edit does to a checklist, values as text, cycles of blockers                                                                                                         |
| `src/server/view.ts`                     | What a page shows about a task                                                                                                                                               |
| `src/server/board.ts`                    | A board: its columns, its cards in their order and where each card can go                                                                                                    |
| `src/server/calendar.ts`                 | The days of the calendar and the due dates and completions on them                                                                                                           |
| `src/server/order.ts`                    | The one order of the projects and the tasks, the states, and the open blockers, as SQL                                                                                       |
| `src/server/plan.ts`                     | What is next in all projects, for the page Plan                                                                                                                              |
| `src/server/find.ts`                     | The filter, the sort of tasks, and the text search of tasks, milestones and items, as SQL                                                                                    |
| `src/server/mcp.ts`, `web.ts`            | The two interfaces. No rules for tasks                                                                                                                                       |
| `src/server/images.ts`                   | The files of task images and of Dump items: receive, check, preview, delete                                                                                                  |
| `src/server/titles.ts`                   | The titles of linked pages: what waits, and the one reader in the background                                                                                                 |
| `src/server/page-read.ts`                | Reads one linked page. The only connection to an address that somebody else chose                                                                                            |
| `network.ts`, `addresses.ts`, `title.ts` | The lookup and the connection, the public addresses, and the scan of a page                                                                                                  |
| `src/server/live.ts`                     | Tells the open pages that something changed                                                                                                                                  |
| `src/server/notifier.ts`                 | The ntfy messages, with their state in the database                                                                                                                          |
| `src/server/github.ts`                   | Reads pull requests from GitHub, with one query for many                                                                                                                     |
| `src/server/time.ts`, `days.ts`          | The time of a task, stored when it has passed, and the days of the one time zone                                                                                             |
| `src/server/backup.ts`                   | The daily copy, and its state from the names in the folder                                                                                                                   |
| `src/server/versions.ts`, `updates.ts`   | The daily look for a new version, and the request of the owner to install it                                                                                                 |
| `src/helper/`, `helper/`                 | `docket-helper`, a program on the server that installs a version and takes it back when it does not start, and its systemd unit. It does not trust what the container writes |
| `src/server/watcher.ts`                  | Reads the linked pull requests each minute                                                                                                                                   |
| `src/server/access.ts`                   | Password, sessions, keys                                                                                                                                                     |
| `src/server/database.ts`                 | SQLite and its migrations. Never change a migration that is on `main`                                                                                                        |
| `skills/`                                | The skills for agents, in the version of the app                                                                                                                             |
| `scripts/skills.ts`, `tool-errors.ts`    | Compares the skills with the tools, and the codes that each tool can return. The tests fail on a code that is not in the list                                                |
| `Dockerfile`, `compose.yaml`             | The image, and an example for a home server                                                                                                                                  |
| `src/ui/worker/`, `src/ui/shares.ts`     | The worker of the browser, which takes what the phone shares, and its storage. No offline use, and no copy of a page                                                         |
| `src/ui/public/`                         | The manifest and the icons of the installed app                                                                                                                              |
| `website/`                               | The website, with its own packages and [design](website/DESIGN.md). A push of it to `main` publishes it                                                                      |
| `src/ui/`                                | React pages                                                                                                                                                                  |
| `src/ui/arrange.tsx`                     | The rows of the Plan and of the page of a project, and how a task moves between states                                                                                       |
| `src/ui/nav.tsx`, `pages/board.tsx`      | The sidebar and the bar on the phone; the board with its dragging                                                                                                            |
| `test/support/docket.ts`                 | Starts the built server on a free port with an empty data folder, a clock that the test moves and an empty pretended internet                                                |

## Verification

Node 24 or later. Run `npm ci` once, and `npx playwright install chromium` for the browser tests.

| Command                                                                                                                 | What                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check`                                                                                                         | The full gate, as in CI, which splits it into parallel jobs                                                                                                                                                                             |
| `npx run-p "check:*"`                                                                                                   | The quick checks: format, lint, types, hints, skills and unused code. Less than a minute                                                                                                                                                |
| `npm run build`                                                                                                         | The server and the UI into `dist/`. The tests use this build, so build first. `dist/ui-dev` has the UI with the development build of React, for the test of its warnings                                                                |
| `DOCKET_DATA=$(mktemp -d) DOCKET_LISTEN=127.0.0.1:8421 DOCKET_ORIGINS=http://localhost:8421 DOCKET_LOGIN=off npm start` | The build with new, empty data at <http://localhost:8421>. It does not touch `.data`                                                                                                                                                    |
| `npx vitest run test/acceptance/flow.test.ts`                                                                           | One acceptance file                                                                                                                                                                                                                     |
| `npx playwright test -g "cannot go away"`                                                                               | One browser test                                                                                                                                                                                                                        |
| `npm run container`                                                                                                     | Builds the image and tests it, with podman or docker. CI does it too. Run it after a change of `Dockerfile`, `backup.ts` or the start. About a minute                                                                                   |
| `npm run helper`                                                                                                        | Builds `docket-helper` and tests it against a real Docker engine inside a container, with the image of `npm run container`. About 4 minutes. Run it after a change of `src/helper`, `src/shared/exchange.ts` or `src/server/updates.ts` |
| `npm run real:github`                                                                                                   | Reads public pull requests from the real GitHub. Not in the gate: it needs the network and `DOCKET_GITHUB_TOKEN_FILE`. Run it after a change of `github.ts`                                                                             |
| `npm run real:speed -- fill <address>`                                                                                  | Fills a new, empty Docket that runs with `DOCKET_LOGIN=off` with 5,000 tasks. Then `measure` and `board` in place of `fill` measure its speed (AC-062). Not in the gate: it takes minutes. Never run it on a Docket with real work      |
| `cd website && npm ci && npm run check`                                                                                 | The gate of the website, as in CI                                                                                                                                                                                                       |
| `npm run format`                                                                                                        | Formats all files                                                                                                                                                                                                                       |

## Release

The owner decides on each release.

1. Set the version in `package.json`, `compose.yaml` and each skill, write its notes in `CHANGELOG.md`, and merge that.
2. When the checks of `main` are green, start the workflow: `gh workflow run --repo daniel-kindl/docket release.yml --ref main`. It runs the jobs of `check.yml`, publishes the image that they used, and makes the tag and the GitHub release with `compose.yaml` and `docket-helper`. It takes about 6 minutes. An agent starts it only when its own rules allow that.

When only the job `publish` fails, run that job again. Never push a tag by hand: the workflow then refuses the version.
