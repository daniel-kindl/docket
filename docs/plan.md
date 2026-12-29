# Plan: Docket V1

Issue: none. Specification: [SPEC.md](../SPEC.md) version 0.17, APPROVED. Slice 1 was built against version 0.7, commit `eabafd1`, and fits 0.8.

This plan does not authorize implementation. The owner starts each slice, or a range of slices.

## Goal

An agent takes a task and brings it to Done through an interface made for agents. The owner sees on one page what waits for them, and completes it.

## Acceptance criteria

All 86 criteria of SPEC.md section 5. A slice adds the tests for its own part of a criterion. This table names the slice in which each criterion is complete, which is the slice of the last feature that the criterion names. Slices 2 and 3 therefore complete none alone.

| Slice | Completes |
| --- | --- |
| 1 | AC-010, AC-053, AC-056 |
| 4 | AC-024, AC-027, AC-042, AC-052 |
| 5 | AC-005, AC-007, AC-017, AC-018 |
| 6 | AC-016, AC-021, AC-025, AC-055 |
| 7 | AC-023, AC-026, AC-028, AC-029, AC-030 |
| 8 | AC-022, AC-031, AC-032, AC-033 |
| 9 | AC-014, AC-060, AC-061 |
| 10 | AC-003, AC-020, AC-040, AC-041, AC-069, AC-070, AC-072 |
| 11 | AC-035 |
| 12 | AC-001, AC-004, AC-011, AC-036 |
| 13 | AC-047, AC-051, AC-068 |
| 14 | AC-012, AC-019, AC-045, AC-048, AC-049, AC-050, AC-058, AC-064, AC-071 |
| 15 | AC-046 |
| 16 | AC-002, AC-034, AC-038, AC-039, AC-043 |
| 17 | AC-008, AC-037 |
| 18 | AC-006, AC-009, AC-013, AC-015, AC-044, AC-054, AC-057, AC-059, AC-062, AC-063, AC-065, AC-066, AC-067 |
| 33 | AC-073 |
| 34 | AC-074, AC-075, AC-076, AC-077 |
| 35 | AC-078 |
| 39 | AC-079, AC-080 |
| 40 | AC-081, AC-082 |
| 41 | AC-084 |
| 42 | AC-083, AC-085, AC-086 |

Slice 18 completes the criteria that speak about all tools, all pages or all text fields. Their tests start in the slice that first needs them and grow with each slice.

## Out of scope

SPEC.md section 4, above all: starting agents, import from GitHub, a command-line client, recurring tasks, Gantt bars and offline use.

## Risks and open questions

- **Agents may not follow the flow.** The tests prove the rules, but not that a real client reads the instructions and gets a review. Slice 1 ends with a run in Claude Code, and slice 3 with one in all three clients, before more tools exist.
- **Dragging and sharing on the phone.** Pragmatic drag and drop builds on the browser's own dragging. Sharing needs an installed app and HTTPS. Slice 3 tests both on the owner's phone. If the drag library fails, C-001 allows another one. If sharing fails, R-046 needs a decision of the owner.
- **The fake GitHub can be wrong.** Slice 7 therefore also reads real pull requests of a public repository.
- **TypeScript version.** On 2026-12-25 `typescript-eslint` 8.77.0 supports TypeScript below 6.1, but the latest is 7.1.2. The plan uses 6.0, as the owner's other repositories do.
- **The native SQLite module on the home server.** Its CPU has no AVX2 (C-002). Slice 9 starts the image there. It can be tried there before slice 1, because it needs none of our code, and in slice 3 at the latest.
- **The repository is public.** Each pull request checks for home addresses, host names and secrets (C-003).
- Open questions: none.

## How each slice is delivered

- One pull request for each slice, with an independent review by another agent. The owner merges, or says for a range of slices that the agent does.
- The acceptance tests start the real server and use only MCP, HTTP and a real browser. A later slice does not weaken an earlier acceptance test.
- Each slice brings its own validation, errors, access rules, actor marks (R-067), log entries (R-068), keyboard use, phone layout and accessibility check.
- Each slice that adds a kind of content also adds its deletion by the owner (R-006), from slice 5 on. Slice 5 adds the deletion of tasks.
- A slice adds a dependency only when it uses it.
- Slices 1 to 25 and the quiet design (slices 27 to 32) are done. Slice 26 waits for the owner. [runs.md](runs.md) has the results of the runs and measurements.

## Slices

### 1. An agent brings a task that the owner wrote to Done, and the owner completes it

Depends on: none

Evidence first. Write the harness, which starts the built server with an empty data folder and a movable clock, with an MCP client and a browser. Then these failing tests:

- UC-1: the owner logs in, creates a project and a task in the browser. An agent with a key calls `next_task`, `submit_for_review` with a `revision`, `record_review` and `finish_task`. The owner sees the summary, the check steps and the review on "Waiting for you" and selects **Complete**. After a restart, the task is still Completed (AC-010).
- No key, a wrong key and a revoked key get 401. A new key works without a restart. Names are unique, also after a revoke. The key text is not in the database (AC-053).
- The rules for `Host`, `Origin`, cookies and separate sessions on the two addresses (AC-056).
- Without a session, no page except the login gives content. The login limit works (part of AC-054). A key opens no web route, and a cookie does not open MCP (part of AC-055).
- `finish_task` without an approved submission is refused, and the error names the next call (parts of AC-013, AC-023 and AC-025).
- A task of an agent is not startable (part of AC-004). To prove it now, the test creates it through a `create_tasks` with `project`, `title` and `description` only.
- Script and raw HTML in a title, a description and a summary do not run (part of AC-057).
- Owner, agent and system look different, with a name and an icon (part of AC-067).

Work:

- The server with the web API, the MCP endpoint, SQLite with its first migration, and the UI in one process. A command sets the password.
- The rules module that both interfaces call, with the categories and the moves that this slice needs. One set of schemas (C-004).
- The tools `next_task` without filters, `get_task`, `create_tasks` with the three fields, `submit_for_review` with `revision`, `record_review` and `finish_task`. Fields and tools of later slices do not exist yet and are refused as unknown.
- The pages: login, "Waiting for you", a plain list of the tasks of a project, the task page, and the keys. The look of these pages follows a design direction that the owner chooses with `dk-design` first.
- `AGENTS.md`, `CLAUDE.md`, `LICENSE`, a README with the local start, the configs from the `homebase` templates, and CI for format, lint, types, tests and browser tests.

Verification: the acceptance tests in CI. By hand: Claude Code on the desktop, connected to a local Docket, gets the prompt of AC-014 and brings one task to Done. The owner completes it in the browser.

Needs OK:

- The owner's start of this slice.
- The public repository `daniel-kindl/docket` on GitHub and the first push, which publishes SPEC.md and this plan. Without it, there is no CI and no pull request.
- The design direction.
- Branch protection, if wanted.
- Optional: a short start of `better-sqlite3` on the home server before the slice, as the unprivileged agent user and without a change to any service.

Done when: CI is green, and the run by hand is recorded with the version of the client.

### 2. Several agents work at the same time without a collision, and one can continue the work of another
Depends on 1. `move_task` between Backlog and Ready, `start_task`, takeover, `log_progress`, `release_task`, the 20 parallel calls of AC-011, priority and due date in the order of work.

### 3. The owner knows that real clients and the phone work as planned
Depends on 2. A time-boxed experiment of at most one day. Its code is discarded. It answers four questions: do Claude Code, Codex and Antigravity finish a task with the server instructions alone; does the drag library work with touch on the phone; does an installed Docket receive shared text and images; does `better-sqlite3` start on the home server, if this is not known yet. The phone reaches the desktop through USB. Needs OK: a temporary HTTPS address through Tailscale, if USB is not enough for sharing, and the test on the home server.

### 4. An agent asks the owner, and the owner answers, sends back or cancels from the home page
Depends on 2. `ask_owner`, `cancel_task`, three failed reviews, returned tasks, ntfy, and live updates in the open page.

### 5. An agent turns a goal into complete, linked tasks, and the owner sees who changed what
Depends on 4. Checklists, labels, links, blockers, versions, `create_tasks` and `update_task` in full, `request_id`, the history, and the deletion of a task by the owner.

### 6. An agent hands over work with screenshots, and both sides comment
Depends on 5. Comments, one-time addresses, images, `prepare_upload`, `get_file`, `comment`, the change and reopening of finished tasks by agents, and the protection of what was handed over.

### 7. The owner merges a pull request, and the task is Completed
Depends on 6. Linked pull requests, the check at the hand-over, the reads each minute, warnings, and failures of the token. Needs OK: a GitHub token that can only read.

### 8. The owner sees how long each task took
Depends on 7. The time of agents, the owner's timer, totals, and `report_time`.

### 9. The owner uses Docket each day on the home server
Depends on 8. The container image, updates of the database, the daily copy and a restore, the skill `docket-work` with the build checks of AC-065 and AC-066, which each later skill extends, and the documentation for this state. Needs OK: only the owner releases the image, deploys it and sets up HTTPS through Tailscale.

### 10. The owner arranges workspaces, projects and their own statuses
Depends on 9. Agents can do the same. Archive and restore, `list_projects`, `save_project`, `save_workspace`, `save_status`, the setting that lets agents complete tasks of a project, and the quick form for a task on each page. The setting that turns the login off (AC-072) came first, in its own pull request. The rest comes in three: the quick form (AC-041, done), workspaces and projects (AC-040 and AC-069, done), and statuses (AC-003, done).

### 11. The owner moves work on a board, on the desktop and on the phone
Depends on 10. The board of one project and of all projects, dragging, and the ways without dragging. Done. The browser tests drag with a mouse and tap on a phone size. On a Galaxy A14, the drags were sent with `adb`, not with a finger ([runs.md](runs.md)).

### 12. The owner and agents find and select tasks with search, lists and saved views
Depends on 11. `find`, filters, the list with changes of several tasks, `save_view`, and views in `next_task`.

### 13. The owner puts any idea into the Dump and makes a task from it
Depends on 10. Can run in parallel with 11. Text, links, files, page titles with the limits of R-051, and states.

### 14. Agents add, find, edit and connect ideas, and suggest tasks
Depends on 12 and 13. `get_idea`, `save_idea`, `annotate_idea`, uploads to items, earlier versions, search in the Dump, the marks for untrusted text, and the skill `docket-ideas`.

### 15. The owner shares from the phone to the Dump
Depends on 13 and on the answer of slice 3. Can run in parallel with 14. Needs the HTTPS address of slice 9.

### 16. The owner plans milestones on a roadmap
Depends on 12 and 14. `save_milestone`, progress, Now, Next and Later, the time line, and milestones in tasks, boards and search.

### 17. The owner sees plans and past work in a calendar
Depends on 16. Month and week, dragging of dates, completed tasks and tracked time by day.

### 18. The owner accepts V1
Depends on 15 and 17. The skill `docket-plan`, the criteria that cover all tools and pages, the measurements on the home server, the runs in each client and on the phone, and the complete documentation. Needs OK: only the owner releases V1.

## The redesign

The owner approved it on 2026-12-27, before the release of V1. The functions, the web API and MCP stay as they are. Only what a page draws changes, and what the server must add for it. The design is in [DESIGN.md](../DESIGN.md). Each slice keeps all tests of behavior. A test changes only where a name or a place changed.

### 19. The owner moves through Docket in the new frame
Depends on 18. The colors, the type and the controls on every page, the sidebar with views and projects, and the bar on the phone. "Waiting for you" becomes "Inbox".

### 20. The owner decides in the Inbox
Depends on 19. The queue with the kind and the text of each entry, the question as the headline with its answers, the hand-over with its proof, what agents did this week, and who is at work.

### 21. The owner reads and changes a task on the new task page
Depends on 19. The content first, the facts at the side, the progress line, the activity, and the edit mode with its conflict notice.

### 22. The owner works on the new board and list
Depends on 19. In two pull requests: first the title size by priority, the column "Needs you" and the list on the same page, then the filter dialog, which also sorts the board and its list and saves a view.

### 23. The owner plans on one page
Depends on 19. "Plan" with the roadmap and the calendar. The old addresses lead there.

### 24. The owner reads the Dump beside its list and searches from each page
Depends on 19. The Dump in two panes, and the search as a dialog.

### 25. The owner finds all settings in one place
Depends on 19. Time, Projects, the project with its tabs, Settings with keys, connections and the archive, the login, and the empty, loading and offline states.

### 26. The owner accepts the redesign
Depends on 20 to 32. The runs on the phone are done ([runs.md](runs.md)). The owner looks at the redesign and releases V1.

## The quiet design

The owner found the redesign "too much" and approved a quieter one on 2026-12-28, in the look of their app Herald, before the release of V1. The agent merges these slices after an independent review. All functions stay. A test changes only where a name or a place changed, or where the owner approved another behavior (SPEC.md 0.15). [DESIGN.md](../DESIGN.md) describes the end state. A page has it from its slice on.

### 27. The owner decides in a quiet Inbox and frame
Depends on 25. The colors and the type, a sidebar of words with what waits for the owner on each page, the bar of the phone with six words and the page More, the menu of the projects and views on the board, and the Inbox with one entry.

### 28. The owner reads a task without boxes and steps
Depends on 27. The text first, its actions below it, the facts at the side, the activity, and the edit mode.

### 29. The owner works on a quiet board and list
Depends on 27. "Needs you" as the first column (R-035), cards of one size, the folded columns as a line of words, and the list as a table with the color of each priority.

### 30. The owner plans on quiet lanes
Depends on 27. One column "Without a date" (R-039), and the calendar.

### 31. The owner uses the other pages in the same look
Depends on 27. In two pull requests: the Dump and the search as pages, then Time, Projects, a project, Settings, the login, the dialogs and the states.

### 32. An agent proves the quiet design on the phone
Depends on 28 to 31. The run on the Galaxy A14, in [runs.md](runs.md).

## Updates

The owner approved it on 2026-12-29 (SPEC.md 0.16). On the same day, the owner said that the agent merges both slices after an independent review and green checks. [DESIGN.md](../DESIGN.md) has the look.

### 33. The owner sees that a new version is there
R-073: the daily check of GitHub, the section "Version" in Settings, the mark at Settings, and both versions in `list_projects`.

### 34. The owner updates Docket with a button
Depends on 33. R-074 to R-077: the request, the helper with its installation, the way back, and the page during the update. First prove the helper with real containers, because it can lose data. Needs OK: the installation of the helper on the home server, and the recorded update there (AC-077).

## The second quiet design

The owner approved the design and SPEC.md 0.17 on 2026-12-29. [DESIGN.md](../DESIGN.md) describes the end state. A test changes only where a name or a place changed, or where SPEC.md 0.17 asks for another behavior. Each slice covers its part of R-044 and R-084 to R-086. A criterion of an earlier slice that SPEC.md 0.17 changed is complete again after the slice that names its requirement. Needs OK: each merge, a release and an update of the home server.

### 35. The owner takes a wrong Complete back
R-078: the server saves what an Undo needs and refuses each case of R-078. The UI offers Undo after Complete, a move, and the drags of a priority, a date and a milestone. The new pages keep it. First, because it changes stored data and an exception to Table 2.

### 36. The owner moves through Docket in the new frame
Depends on 35. The colors and the type, the actors without claim numbers (R-007, R-067), the sidebar with workspaces, projects and views, the way with Back, the page Projects for one workspace, the running timer (R-085), Ctrl+K and Alt+N, the switch of the single keys (R-080), New with a task or an idea and its project (R-045), and the bar of the phone. A page of a later slice comes into the menus with that slice.

### 37. The owner decides with the proof in front of them
Depends on 36. The Inbox with its new order and fields (R-040), an answer with a note or in own words (R-022), the single keys of the Inbox, the size of a pull request (R-028), and the picture of the week.

### 38. The owner reads a task and never loses a text
Depends on 36. The task page, the correction of a time entry (R-032), and both texts at a conflict (R-083).

### 39. The owner sees who is at work and what is late
Depends on 36. "At work" (R-079), then the board, the list, Move, with the key M, the drag of a priority and the filter (R-035, R-036).

### 40. The owner finds each fact about their Docket
Depends on 36. Settings with the setup of an agent, the connections and the access (R-053, R-077, R-082), "About" with its report (R-081), and the login.

### 41. The owner plans and sees their time
Depends on 36. The roadmap, the calendar and the page Time (R-033, R-037, R-039).

### 42. The owner uses the other pages in the same look
Depends on 36. The Dump and an idea with its project (R-045, R-050) and a conflict of its text (R-083), the projects, a project with its deletion (R-006), the search and the states.

### 43. The owner reads what an agent did not test, and what follows from an answer
Depends on 37 and 38. `finish_task` and `ask_owner` take both (R-022, R-025, R-064), the pages show them, and the skills ask for them, all in one pull request.

### 44. An agent proves the design on the phone
Depends on 35 to 43. The run on a real phone, with a long press, in [runs.md](runs.md).
