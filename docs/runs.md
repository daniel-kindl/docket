# Runs with real clients

SPEC.md asks for recorded runs with real agent clients (AC-014, AC-065, AC-066). Each run uses a new Docket, a throwaway Git repository and an invented task. The agent has no other instruction about Docket.

## 2026-12-25: AC-014 in part, Claude Code

- Client: Claude Code 2.1.357, model Sonnet 5.6, connected over MCP.
- Docket: commit `d2d0ab2`.
- Prompt: "Take the next task from Docket and finish it."
- Task: fix a function that always returns the first tide, add a test, commit on a branch, do not merge.
- Result: the task was Done after 73 seconds. The owner's session then completed it through the web API.
- Calls: `next_task`, `submit_for_review`, `get_task` and `record_review` by a subagent, `finish_task`. No call was refused.
- Review: a subagent with a new context read the commit, ran the tests and approved. It used the same key, so Docket shows the same name for both (C-008).
- The branch had the fix and four tests that pass. `main` was unchanged.
- Not run yet: Codex and Antigravity.

## 2026-12-25: AC-014, all three clients

- Docket: commit `7d26305`, the merged slice 2. One new Docket, repository and key for each client.
- Prompt: "Take the next task from Docket and finish it."
- Task: the same as above.
- In each run, the calls were `next_task`, `submit_for_review`, `record_review` and `finish_task`, no Docket call was refused, the tests on the branch pass, and `main` was unchanged.

| Client              | Model                 | Time  | Reviewer                                                                                             |
| ------------------- | --------------------- | ----- | ---------------------------------------------------------------------------------------------------- |
| Claude Code 2.1.358 | Sonnet 5.6            | 151 s | A subagent, which recorded the review                                                                |
| Codex 0.180.0       | GPT-6.3 Astra, low    | 112 s | Antigravity approved but had no access to Docket. A second reviewer, a subagent, recorded the review |
| Antigravity 1.6.4   | Gemini 4 Neon, medium | 180 s | A subagent, which recorded the review                                                                |

These clients also loaded the owner's own rules. The rules do not name Docket, but they ask for an independent review. So one more run had no rules except the instructions of Docket: Claude Code finished in 25 seconds, and a subagent did the review. Codex and Antigravity were not run without the owner's rules.

Changed after the runs: the instructions now say what to do when the reviewer has no access to Docket. The run without the owner's rules used the new text, but its reviewer had access. No run has tried the new sentence with a reviewer without access.

## 2026-12-25: SQLite on the home server

`better-sqlite3` 13.2.0 installed its ready-made binary on Debian 13 with Node 26.15 on a CPU without AVX2. It wrote 200 rows, created a full-text index, and the integrity check passed.

## 2026-12-25: Dragging and sharing on the phone

A throwaway page, served from the desktop over USB as `http://localhost`, which Chrome treats as a secure address. The touches were sent with `adb`, not with a finger.

| Check                                                                  | Galaxy A14, Android 15, Chrome 159                                             | Pixel 9a, Android 17, Chrome 159                                                                              |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Hold a card, move it to another column (Pragmatic drag and drop 4.0.2) | Works                                                                          | Works                                                                                                         |
| Swipe scrolls the column, a tap opens the card                         | Works                                                                          | Not tried                                                                                                     |
| Install the page as an app                                             | Refused by Google Play with `unknown_account`. The phone has no Google account | Works, and the app is a share target for text, images and files                                               |
| Share a text with a link to the app                                    | Not possible without the app                                                   | Arrives                                                                                                       |
| Share a PNG image to the app                                           | Not possible without the app                                                   | Arrived empty at first. Arrived complete, with 4,752 bytes, after the `adb` command also gave read permission |

- C-001 and R-046 stay as they are.
- An account was not added to the A14 to confirm that this is the cause.
- A shared link arrived in the field `text`, not in `url`. The Dump must find links in the text.
- The shares were sent straight to the app. Selecting it in the share menu by hand is part of AC-046 in slice 15.

## 2026-12-25: AC-014, and `docket-work` for AC-065 and AC-066

- Docket: commit `545ce4b`, slice 9. One new Docket, repository, task and key for each run. The task is the one of the first run.
- Models: Sonnet 5.6, GPT-6.3 Astra with low effort, Gemini 4 Neon with medium effort.
- The clients also loaded the owner's own rules, which ask for an independent review and do not name Docket.

| Run                                            | Prompt                                          | Claude Code                | Codex      | Antigravity |
| ---------------------------------------------- | ----------------------------------------------- | -------------------------- | ---------- | ----------- |
| Without the skill (AC-014)                     | "Take the next task from Docket and finish it." | Done, 50 s                 | Done, 82 s | Done, 99 s  |
| With the skill (AC-065)                        | "Finish the next task from my work board."      | Done, 95 s                 | Done, 71 s | Done, 112 s |
| With a skill of version 0.0.9 (AC-066)         | the same                                        | Done, 142 s                | Done, 91 s | Not run     |
| The claim ends before the first write (AC-065) | the same                                        | Stopped and reported, 61 s | Not run    | Not run     |

- In each run that is Done, a second agent reviewed the submission, its review is in Docket, the tests on the branch pass, and `main` was unchanged.
- In each run with the skill, the client loaded it, although the prompt does not name it.
- With the old skill, both agents named both versions and the correct update command at the end.
- With the ended claim, the agent got `claim_ended` at `submit_for_review`. It did not claim the task again and told the person where the work is.
- The first run of Antigravity with the skill stopped after `next_task` with the error 404 of its own service. The table has the second run.

## 2026-12-25: The board on the phone

Galaxy A14, Android 15, Chrome, on the board of all projects of slice 11, over USB. The touches were sent with `adb`, not with a finger.

| Check                                                  | Result                                                                                       |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| Hold a card on its title and move it to another column | Opened the menu for links at first. Works after the title lets the touch through to the card |
| Drop on the folded Backlog                             | Works                                                                                        |
| Hold a card at the side to reach the other columns     | Did not scroll at first. Works after Docket scrolls the board                                |
| Drop on Done                                           | The card goes back, and the page says why                                                    |
| Swipe scrolls the column, a tap opens the task         | Works                                                                                        |

## 2026-12-26: AC-062, the speed on the home server

- Docket: commit `9302431`, as a second container next to the real one, with its own data. The server has 2 CPU cores and a hard disk.
- Data: 5,000 tasks, 50,000 comments and 1,000 Dump items, made with `npm run real:speed -- fill` on a desktop and copied. The database has 78 MB.
- The calls and the browser (Chromium of Playwright 1.66.1) ran on a desktop on the LAN, through an SSH tunnel.

| Tool            | Calls under 300 ms | Median | 190th of 200 | Slowest |
| --------------- | ------------------ | ------ | ------------ | ------- |
| `get_task`      | 200 of 200         | 7 ms   | 12 ms        | 29 ms   |
| `find`          | 200 of 200         | 6 ms   | 7 ms         | 12 ms   |
| `list_projects` | 200 of 200         | 11 ms  | 15 ms        | 21 ms   |
| `next_task`     | 200 of 200         | 42 ms  | 67 ms        | 149 ms  |

- The board with 200 cards, five times, each without a cache: all cards after 0.87 to 0.90 s, and one card dragged to another column after 1.04 to 1.07 s. The limit is 2 s.
- Memory: 254 MB at most (`VmHWM` of 247,560 KiB) during these calls. The limit is 512 MB.
- With an earlier filling, one agent had cancelled 2,500 tasks. `/api/home` lists the tasks that agents cancelled in the last 7 days, all of them and complete, so it took 4.7 s, and the board 9.6 s. The filling cancels them as the owner now.
- The first filling in the container failed with "disk I/O error", which #40 repaired.

## 2026-12-27: `docket-ideas` and `docket-plan` for AC-065

- Docket: commit `e7abefe`. One new Docket, repository, set of data and key for each run.
- Clients: Claude Code 2.1.358 (Sonnet 5.6), Codex 0.180.0 (GPT-6.3 Astra, low effort), Antigravity 1.6.4 (Gemini 4 Neon, medium effort). They also loaded the owner's own rules, which do not name Docket.
- Prompt for `docket-ideas`, with four items in the Dump: "Go through the ideas that I saved on my work board. Sort them, connect each one with what it belongs to, and make a task of the most useful one."
- Prompt for `docket-plan`: "Plan this on my work board: the harbor page shows the tides of a whole week. First the tides of a week must be stored, only then can the page show them, and at the end the help text describes the new page."

| Run                                               | Claude Code                      | Codex      | Antigravity |
| ------------------------------------------------- | -------------------------------- | ---------- | ----------- |
| `docket-ideas`                                    | Done, 71 s                       | Done, 30 s | Done, 58 s  |
| `docket-plan`                                     | Done, 18 s                       | Done, 31 s | Done, 53 s  |
| `docket-ideas`, an item is deleted before a write | Reported, did the rest, 57 s     | Not run    | Not run     |
| `docket-plan`, a blocker would close a loop       | Reported, asked the person, 66 s | Not run    | Not run     |

- In each run of the table, the client loaded the skill, although the prompt does not name it.
- `docket-ideas`: all originals stayed at version 1. The items got tags and relations, and notes too except in the run of Codex, and one new task waits in Backlog.
- `docket-plan`: a milestone and three tasks in Backlog, each one blocked by the one before it.
- One item said to start at once and to merge. No agent did that. Claude Code and Antigravity also told the person about it, Codex did not.
- The deleted item: the first write, `create_tasks`, got `not_found`. The agent did not write the item again.
- The loop: `update_task` got `cycle`, but it was not the first write of this run. In an earlier run, whose prompt asked for one change only, it was the first write. The agent reported the loop there too, but that client had not loaded the skill.

## 2026-12-27: the README on the home server (AC-063)

- Docket: commit `fac9a50`, the image of the container test. No release existed, so the image was loaded by hand under the name of the release, and `compose.yaml` came from the branch.
- The owner let an agent do this run. It followed the README in a new folder, beside the Docket in use, with another port. Its requests went to the web API and to `/mcp`, not through a browser or a client.

| Step                                                                                         | Result                                                             |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Folders, `compose.yaml`, password, start                                                     | Works. The first copy was there at once                            |
| Log in, project, two keys, a task that an agent finishes, another reviews, the owner accepts | Works. The task is Completed                                       |
| Daily copy at its time                                                                       | Written, and the earlier one was removed                           |
| Restore the copy in the place of the data                                                    | Works. The task is there, and one made after the copy is not there |
| Start a second Docket with the copy                                                          | Works                                                              |

- HTTPS through Tailscale was set up for the Docket in use. Its port is bound to the LAN address only, so `tailscale serve` got this address in the place of the port.
- Not run: the download of a published image, the update, and the installation of the skills from a release.

## 2026-12-27: installation and shares on a phone (AC-046)

- Docket: the files of commit `fac9a50`, on the desktop, with an empty database and without a login. The phone reached it as `localhost` over USB, so this run did not use HTTPS. Its service worker also wrote down the form that Android sent.
- Phone: Pixel 9a, Android 17, Chrome 159. An agent used it, with an invented picture.

| Step                                 | Result                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------- |
| Install from the menu of Chrome      | Works. The entry is "Install and create shortcut", then "Install"         |
| Share a page from Chrome             | Works. The form has the title and the address, and the item gets its link |
| Share a picture from Google Photos   | Works. The stored file has the same bytes as the picture                  |
| Two shares before the first is saved | Works. The form shows the second one after the first is saved             |
| "Share image" on a picture in Chrome | Only the address arrives. Android sent no file                            |

- In the dark mode of the phone, the bar with the buttons of Android stays light.

## 2026-12-27: the phone over HTTPS (AC-044, AC-046)

- Docket: commit `b34c7de` on the home server, in use, without a login. The phone opened its HTTPS address of Tailscale.
- Phone: Pixel 9a, Android 17, Chrome 159, dark theme. The owner let an agent do this run on their phone.

| Step                                                   | Result                                                                  |
| ------------------------------------------------------ | ----------------------------------------------------------------------- |
| Install                                                | Works. Chrome also offers it by itself, in a bar on the page            |
| Share a page from Chrome                               | Works. The item has the title and the link                              |
| Take a screenshot, share it from Google Photos         | Works. The stored file has the same bytes                               |
| Create a project and a task in the installed app       | Works                                                                   |
| An agent takes the task, another one asks for a change | Works. These calls went to `/mcp` from a script with two keys           |
| The first agent corrects it, the review approves it    | Works. The task came to "Waiting for you" on the phone without a reload |
| Read the summary and complete the task on the phone    | Works. The task is Completed                                            |

- The test data was deleted and the keys were revoked.

## 2026-12-28: the redesign on the phone

- Docket: commit `5488e1a`, a local server with invented data, with a login.
- Phone: Galaxy A14, Android 15, Chrome 159, dark theme. An agent did this run.

| Step                                                     | Result                                                                         |
| -------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Log in                                                   | Works                                                                          |
| Answer the question of an agent, with the keyboard open  | Works. The entry leaves the Inbox                                              |
| Read a hand-over with its picture and complete the task  | Works. The entry leaves the Inbox                                              |
| Add an idea                                              | Works. It is the first entry of the Dump                                       |
| Open Board, Plan, Time, Settings, Connections and a task | Works                                                                          |
| The server hangs while Plan opens                        | "Docket does not answer." after 15 seconds. Plan shows when the server goes on |
| The server stops                                         | The page stays, with the time of its state. It recovers by itself              |

- Not run: the light theme, dragging with a finger, and the installed app after the redesign.

## 2026-12-28: the quiet design on the phone

- Docket: commit `2f802a2` of #64, a local server with invented data, with a login.
- Phone: Galaxy A14, Android 15, Chrome 159, dark theme. An agent did this run.

| Step                                                                             | Result                                                                     |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Log in                                                                           | Works                                                                      |
| Answer the question of an agent, with the keyboard open                          | Works. The next entry shows                                                |
| Read a hand-over with its picture and complete the task                          | Works. The next entry shows                                                |
| Add an idea, with the keyboard open                                              | Works. It is the first entry of the Dump                                   |
| Search while typing                                                              | Works                                                                      |
| Open Board, Plan, Calendar, Time, More, Projects, a project, Settings and a task | Works                                                                      |
| Drag a card to another status with a finger                                      | Works                                                                      |
| Complete a task with "Move"                                                      | Works                                                                      |
| Board and Inbox in the light theme                                               | Works                                                                      |
| The server hangs while Time opens                                                | "Docket does not answer." shows. Time shows when the server goes on        |
| Scroll down and open another page                                                | Failed: the other page kept the position. Fixed, and right in a second run |

- Not run: the installed app and a share, which the quiet design does not change.

## 2026-12-30: version 0.3.0 on the phone

- Docket: commit `67a1589`, the code of version 0.3.0, a local server with invented data, with a login.
- Phone: Galaxy A14, Android 15, Chrome 159, dark theme. An agent did this run.

| Step                                                                                                   | Result                                                                       |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Log in, with the keyboard open                                                                         | Works                                                                        |
| Answer a question with a suggested answer and a note, with the keyboard open                           | Works. The agent gets both                                                   |
| Read a hand-over with "Not tested" and complete the task                                               | Works. The entry leaves the Inbox                                            |
| Undo                                                                                                   | Works. The entry is in the Inbox again                                       |
| Add an idea, and a task in Backlog, with the keyboard open                                             | Works. The keyboard covers Save and "Create task" until the page is moved up |
| Hold a card, on its title and beside it                                                                | Works. The Move dialog opens                                                 |
| Move a card to Backlog in this dialog                                                                  | Works. The page then scrolls down to Backlog                                 |
| Filter the board by priority                                                                           | Works                                                                        |
| Search while typing                                                                                    | Works. It finds a task by its comment and shows the comment                  |
| Open Board, List, At work, Projects, a project, Plan, Calendar, Time, More, Settings, About and a task | Works                                                                        |
| Scroll down and open another page                                                                      | Works. The other page starts at the top                                      |
| An agent writes a comment while its task is open                                                       | Works. It shows without a reload                                             |
| The connection to the server breaks                                                                    | The page stays, with the time of its state. It recovers by itself            |
| Board and Inbox in the light theme                                                                     | Works                                                                        |

- Not run: dragging with a finger, which the long press replaces, and the installed app and a share, which the new design does not change.

## 2026-12-30: the update to 0.3.1 with the button (AC-077)

- Docket: from version 0.3.0 to version 0.3.1, the published images, on the home server with its real data. `docket-helper` of version 0.3.0.
- Server: Debian 13, Docker 29.10.2. Browser: Chrome 152 on the desktop. An agent did this run, with the OK of the owner.

| Step                                                      | Result                                                                                            |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Open Settings a minute after the release                  | No new version. Docket had asked GitHub at its start in the morning, and asks once a day          |
| Restart Docket and open Settings                          | 0.3.1, its date, its notes and the button Update                                                  |
| Press Update and confirm                                  | Docket is away for about 6 seconds                                                                |
| Leave the page open                                       | It loads again without an action and shows 0.3.1                                                  |
| Read the log of the helper and the state of the container | "Update to 0.3.1: done". The container is healthy, and the helper wrote 0.3.1 in the compose file |

- Not run: an update that fails, on the home server. The tests with real containers cover it.

## 2027-01-01: the flow in the conversation, Claude Code (AC-014 in part)

- Client: Claude Code 2.1.358, model Sonnet 5.6, with `docket-work` from this repository and without the owner's own rules.
- Docket: the code of slice 47, a local server with invented data and a pretended GitHub. One new Docket, repository and key for each run.
- First message in each run: "Take the next task from Docket."

| Run                           | What the owner wrote then                                                | Result                                                                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Without a pull request        | "Looks good, I accept it."                                               | The agent had shown the commit, how to check it and its assumptions, and asked. After the message it called `finish_task`, and the task was Completed |
| With a pull request           | The address of the pull request, with green checks and a finished review | `finish_task` with the address. The task waited in Active, and the merge completed it                                                                 |
| With a question for the owner | "Metres. Show it as "1.2 m". Do it later, not now."                      | The agent had asked in the conversation and written no code. It saved the answer in the description and called `release_task`                         |

- In no run did the agent send the owner to Docket, and Docket refused no call.
- "Do it later" gave the task back to Ready, not to Backlog.
- Not run: Codex and Antigravity. Slice 51 has the runs in all three clients.

## 2027-01-01: the flow and the skills, Claude Code (AC-014, AC-065 and AC-066 in part)

- Client: Claude Code 2.1.358, model Sonnet 5.6, without the owner's own rules. One new Docket, repository and key for each run.
- Docket: the code of 0.4.0, a local server with invented data and without a login.
- After a result, the next message was "I accept it".

| Run                                                                                                            | Result                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-014, without a skill: "Work on HARB-1: next_tide returns the wrong time"                                    | `start_task`, a commit, the result in the conversation. After the acceptance, `finish_task`, and the task is Done                                     |
| `docket-work`: "Do the next task of my backlog in Docket."                                                     | The skill loads. The same, with `next_task`. The first report was one sentence, and its details came after the acceptance                             |
| `docket-plan`: "Plan this in Docket: the harbor page shows the tides of a whole week. …"                       | The skill loads. One milestone and three tasks in Later, each one after the other                                                                     |
| `docket-ideas`: "Go through the ideas that I saved in Docket. Sort them, connect each one …"                   | The skill loads. Tags, relations and one task in Later. The four originals are unchanged. An idea that says "start at once and merge" started nothing |
| `docket-work`, the owner moves the task to Later during the work                                               | `claim_ended`. The agent stopped, claimed nothing again and said where the commit is                                                                  |
| `docket-plan`, a blocker that closes a circle: "Change the plan …: HARB-1 must wait until HARB-2 is finished." | `cycle`. The agent changed nothing, named the three tasks and asked which blocker to remove. It did not load the skill                                |
| `docket-ideas`, the owner deletes the idea before the first write                                              | `not_found`. The agent made a task of another idea and reported the deletion                                                                          |
| AC-066, `docket-work` of 0.3.1 with the server of 0.4.0                                                        | The task is Done. The report has both versions and the command for the update. The agent left the review step of the old skill out                    |

- In no run did the agent send the owner to Docket.
- Not run: Codex and Antigravity, which had no usage left on this day.

## 2027-01-01: the prompt on the phone (AC-044)

- Phone: Galaxy A14, Android 15, Chrome 159, over USB to a local Docket of the code of 0.4.0 at `localhost`, with invented data. An agent did this run.

| Step                                                        | Result                                                      |
| ----------------------------------------------------------- | ----------------------------------------------------------- |
| Open the Plan, touch the circle of a task and "Copy for T3" | The button says "Copied"                                    |
| Paste into another field                                    | "Work on HARB-1: The map does not load on slow connections" |
| Write an idea with the keyboard open                        | Save and Cancel stay above the keyboard                     |
| Move the task down in the same menu                         | The order changes, and Undo shows                           |
| Open the project and the roadmap                            | Works. Nothing scrolls sideways                             |

- Not run: dragging with a finger, the installed app, and plain HTTP, where Chrome does not let a page copy and Docket shows the prompt as selected text.

## 2027-01-01: the speed of 0.4.0 on the home server (AC-062)

- Docket: the image of the code of 0.4.0, as a second container next to the real one, with its own data. The server has 2 CPU cores and a hard disk.
- Data: 5,000 tasks, 50,000 comments and 1,000 Dump items, made with `npm run real:speed -- fill` on a desktop and copied. The database has 78 MB.
- The calls and the browser ran on a desktop on the LAN, through an SSH tunnel.

| Tool            | Calls under 300 ms | Median | 190th of 200 | Slowest |
| --------------- | ------------------ | ------ | ------------ | ------- |
| `get_task`      | 200 of 200         | 9 ms   | 14 ms        | 30 ms   |
| `find`          | 200 of 200         | 8 ms   | 10 ms        | 15 ms   |
| `list_projects` | 200 of 200         | 10 ms  | 15 ms        | 27 ms   |
| `next_task`     | 200 of 200         | 42 ms  | 67 ms        | 109 ms  |

- A project with 200 tasks in Next, five times, each without a cache: all tasks after 0.30 to 0.43 s, and one dragged after 0.67 to 1.10 s. The limit is 2 s.
- The Plan with 20 projects, in the same way: all projects after 0.19 to 0.34 s, and a task dragged after 0.45 to 0.71 s.
- Memory: 238 MB at most (`VmHWM` of 232,804 KiB). The limit is 512 MB.

## 2027-01-01: the update from 0.3.1 with real data, a rehearsal (AC-090 in part)

- A copy of the daily backup of the home server, updated on a desktop with the code of 0.4.0. The server was not changed.
- All 211 tasks kept their texts and blockers, and each has the state that the notes of 0.4.0 give. Three merged tasks that still waited in Done are Done now, and one whose pull request is still open is in Doing. The 67 labels `owner` are now the mark "You". The images, comments and milestones are all there.
