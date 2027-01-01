# Plan: Docket as the plan and the backlog

Issue: none. Specification: [SPEC.md](../SPEC.md) version 0.19. Look: [DESIGN.md](../DESIGN.md). Slices 1 to 44 built the versions 0.1 to 0.3 and are done. Their plan is in the commit `50eca04`, and [runs.md](runs.md) has their runs and measurements.

On 2027-01-01 the owner approved the behavior and the mockup, and asked to start the work after an independent review.

## Goal

The owner opens one page, sees what is next in each project and sets the order. They start, answer and accept work in T3 Code only, and agents keep Docket true.

## Acceptance criteria

Each criterion of SPEC.md section 5. Those that version 0.19 did not change stay proved by their tests. This table names the slice that completes each changed or new one.

| Slice | Completes | Evidence |
| --- | --- | --- |
| 45 | AC-087 | Parallel MCP test and browser test |
| 46 | AC-011, AC-035, AC-038, AC-041, AC-089 | Browser test on both sizes, MCP test |
| 47 | AC-010, AC-025, AC-028, AC-029, AC-059, AC-082, AC-088 | MCP test with the fake GitHub, browser test |
| 48 | AC-001, AC-002, AC-004, AC-005, AC-006, AC-007, AC-009, AC-012, AC-013, AC-016, AC-020, AC-021, AC-040, AC-049, AC-064, AC-067, AC-090 | Table test, parallel test, and an update of a database that 0.3.1 wrote |
| 49 | AC-008, AC-039, AC-078 | Browser and web API test |
| 50 | AC-043, AC-072, AC-080, AC-084, AC-085, AC-086 | Browser test |
| 51 | AC-014, AC-044, AC-062, AC-065 | Recorded runs in each client, on the phone and on the home server |

## Out of scope

SPEC.md section 4, above all: a link that opens a new conversation in T3 Code, notifications, and any place where the owner accepts work in Docket.

## Risks and open questions

- **The update changes stored data, and there is no way back to 0.3 after it.** Slice 48 proves it with a database that the real 0.3.1 wrote and compares each text before and after. The helper keeps a copy and goes back by itself when the new version does not start (R-076).
- **Slice 47 removes what slice 48 would convert.** So each slice converts the records of what it removes, in its own migration. Slice 48 tests the update from the database of 0.3.1 through all of them, and from one that the commit before it wrote.
- **`main` has both models between the slices.** Docket works after each slice, but nothing is released before slice 51. The home server stays on 0.3.1.
- **Agents may still send the owner to Docket.** The tests prove the tools, not the behavior of a client. Slice 47 ends with one run in Claude Code, before slice 48 changes the data. Slice 51 has the runs in all three clients.
- **An agent can call `finish_task` before the owner accepted the work** (C-016). The task is then Done too early, and one sentence in the conversation reopens it.
- **Less code must not mean less proof.** A test goes away only with the requirement that it proves. Each pull request lists the removed tests with their requirement.
- **The repository is public.** Each pull request checks for home addresses, host names and secrets (C-003).
- Open questions: none. The owner has not seen yet that saved views and the change of several tasks at once go away (A-025).

## How each slice is delivered

- One pull request for each slice, with an independent review by another agent. The owner merges, or says for a range of slices that the agent does.
- The acceptance tests start the real server and use only MCP, HTTP and a real browser.
- Each slice brings its own validation, errors, access rules, actor marks (R-067), log entries (R-068), keyboard use, phone layout and accessibility check.
- A slice removes the pages, tools, tables and tests that nothing needs after it. Before it removes a table, it converts the records as R-090 says.
- The slices change the same files, so they come one after the other.

## Slices

### 45. The owner sees what is next in all projects and sets the order
Depends on: none

Evidence first: an acceptance test of the order (R-087) over HTTP and MCP, with a drag inside a group, a move of the old board, a returned task, a Ready task with an open question, an archived project and parallel moves with `next_task`; a test of the first values and of the saved file on a database of 0.3.1, which 0.3.1 opens again; and a browser test of the part of AC-040 that this slice has.

Work:

- Before the first change, also before `VACUUM`, the start saves the database of 0.3 as a file that stays (R-090). The slices after this one do not replace it.
- The database gets one place for each project in the order of all projects, and one for each open task in its project and state. The first values for the projects are the order of the workspaces and then the one inside each. Those for the tasks are the returned ones first, then the order of work of today.
- Each way of today that creates, moves or returns a task keeps the order true: the rule is in one function, which the creation and each move call. A move between Active, Review and Done stays in Doing and keeps the place. A project that is created, or moved inside its workspace on the old page, gets its place in the one order too.
- The server maps the categories of today to the four states for the page: Backlog is Later, Ready is Next, Active, Review and Done are Doing, Completed and Cancelled are Done.
- `GET /api/plan` answers the rows of the Plan. The owner can set the place of a project and of a task, also together with a move to another state. `save_project`, `update_task` and `move_task` take `position`.
- What can be started does not change in this slice. A Ready task with an open question is on the Plan with the mark "Question" and is not startable, and the label `owner` is only a label until slice 46.
- `next_task`, `find` and the Plan use this order. Inside Next, a returned task no longer comes first, and the tests of today that say so, or that say that the priority is an order, change with R-087 and R-011.
- The page Plan is at `/`, with drag, the keyboard and the phone layout. The Inbox moves to `/inbox` and stays in the menu until slice 47. The roadmap and the calendar keep their addresses, and their entry in the menu is "Roadmap".

Verification: the tests above in the full gate, and a look at the page beside the mockup in both themes and on the phone size.

Needs OK: the merge.

Done when: the owner changes the order on the Plan, and `next_task` follows it.

### 46. The owner plans one project and starts a task in T3 Code with one paste
The page of a project by state with its milestones (R-035, R-038), the mark "You" with the conversion of the label `owner`, and "Copy for T3" in all its places (R-089).

### 47. An agent finishes work that the owner accepted in the conversation
The new `finish_task`, the merge with any commit, `release_task` with a target, the page of a task, the instructions and the skills. The Inbox, "At work", reviews, questions and notifications go away. Its migration turns their texts into notes and moves the tasks in Review and Done and those with an open question (R-090). Changes stored data, so it is reviewed twice. A recorded run in Claude Code.

What slice 48 takes over from it in the database:

- Migration 30 is the first half of R-090. The categories are `backlog`, `ready`, `active`, `completed` and `cancelled`, and no table or status of the old flow is left. The history in `moves` and the undone moves still name `review` and `done`, and slice 48 must convert or keep them.
- `tasks.waits` is the number of the move that began the wait for the merge, and NULL when the task does not wait. Each move, each claim and each change of the linked pull requests ends the wait. Undo brings it back. `moves.waits` is 1 for the move that began one.
- Each old text is a row in `notes` with its kind: `submission`, `review`, `handover`, `question`, `answer` and `send_back`. New notes have `progress`, `release` and `finish`.
- The time that a task waited for the owner is deleted. The time of a review stays until slice 49.

### 48. The owner updates from 0.3 and keeps all work in four states
The states in the database and in each tool (Tables 1 to 4), and the proof of the whole update (R-090). The board, the list, the saved views and the statuses go away. Changes stored data, so it is reviewed twice.

What the slices after it take over:

- The calendar, the time and the roadmap work without saved views until slice 49 removes or changes them.
- `moves.state` has the new states. `moves.category` keeps the old name of a move that 0.3 made, and it is NULL for each new one. The history shows that old name.
- Cancelled is not a state. It is `tasks.cancelled` beside the state Done.
- The addresses of the board and of the saved views lead to the Plan or to the page of their project.
- The new limits of the search, the menu and the keys of slice 50 are not there yet.

### 49. The owner sees and moves the milestones of all projects
The roadmap (R-039) and the Undo of each change that is left (R-078). The calendar and the time go away. Changes stored data.

Evidence first: AC-008 in `find.test.ts` and on the page of a task, AC-039 in the browser, and the Undo of a place of a task and of a project in `undo.test.ts`.

Work:

- The roadmap gets the address `/roadmap`. `/plan`, `/plan/calendar` and `/calendar` lead to it, and `/time` leads to the Plan.
- The headline of the roadmap is the one of R-084 already.
- A change of the order of tasks or projects has an Undo. The Undo of a move is refused after a later change of its place.
- A due date has no Undo: only the calendar could drag it, and the form for it is an edit.
- The timer, the time of agents, the tool `report_time` and the table `time_entries` go away. `docket-0.3.db` keeps the time (A-028).

Done when: the owner drags a milestone from Later to Now, takes it back, and no page or tool speaks of the calendar or of time worked.

### 50. The owner finds each page in the new frame
The sidebar, the bar of the phone, the way, the headlines, the search, the keys, the Dump and Settings (R-043, R-080, R-084 to R-086).

Evidence first: each limit alone in `find.spec.ts`, M on the Plan in `plan.spec.ts`, the headlines in `plan.spec.ts` and `dump.spec.ts`, and the sidebar, the bar, the way and the addresses of 0.3 in `frame.spec.ts` and `way.spec.ts`. AC-086 and the login have their tests already.

Work:

- The sidebar has the word "Projects", which opens the page of the projects, and a half circle for a task in Doing in place of the agents. The names of the workspaces are there only when there are several.
- The bar of the phone has the Roadmap in place of the projects, which are on the page More.
- The way to a project and to a task starts at the Plan.
- The page Search has a choice for the state, the project, the label, the milestone and the mark "You". The address keeps them. With one of them, it shows tasks and their comments only.
- M works on the Plan too.
- The field of the Dump is above the ideas. It opens the form, which has the project and the files.

Done when: the owner reaches each page from the sidebar and from the bar, and the search shows only the tasks with the mark "You" of one project.

### 51. The owner installs the new version
The documentation, the pictures with invented data and the website, the runs in each client and on the phone, the measurement on the home server, and the release 0.4.0. Needs OK: the release, and the update of the home server.

Evidence first: `check:release` fails until the notes of 0.4.0 are there. Each run is in [runs.md](runs.md).

Work:

- The version 0.4.0 is in the package, in `compose.yaml` and in the three skills. The notes name what goes away and the file `docket-0.3.db` (R-090).
- The README, the guides and the website tell the flow of section 3 of the specification, with new pictures. The merge publishes the website, so it waits for the OK of the release.
- The runs: the prompt of "Copy for T3" (AC-014), each skill with and without an error (AC-065), and an older skill (AC-066). Claude Code is first. Codex and Antigravity follow when they have usage.
- The speed on the home server (AC-062), with a second container and its own data, which goes away after it.
- The prompt copied on the phone (AC-044).

Done when: the home server runs 0.4.0 with all tasks of the owner, and the agents have its skills.
