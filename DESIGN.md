---
name: Docket
description: A quiet tool for work. The headline says the state or the decision.
colors:
  light:
    page: '#FFFFFF'
    side: '#F3F4F6'
    raised: '#FFFFFF'
    ink: '#14161A'
    mid: '#555B66'
    line: '#E3E5E9'
    ring: '#D6D9DF'
    field: '#858B97'
    go: '#0D8341'
    on-go: '#FFFFFF'
    ok: '#0B7A3B'
    alarm: '#B3261E'
    alarm-page: '#FDECEB'
    waiting: '#FFF1CF'
    on-waiting: '#6B4700'
    sun: '#FFD23F'
    on-sun: '#14161A'
    focus: '#2F6BEA'
    urgent: '#B3261E'
    high: '#A34700'
  dark:
    page: '#17191D'
    side: '#101215'
    raised: '#24272D'
    ink: '#F1F2F4'
    mid: '#ADB2BC'
    line: '#2B2E35'
    ring: '#3A3E47'
    field: '#7C828E'
    go: '#35C274'
    on-go: '#04200F'
    ok: '#4FD48A'
    alarm: '#FF8A80'
    alarm-page: '#3B1D1B'
    waiting: '#40320F'
    on-waiting: '#FFDF9C'
    sun: '#FFD23F'
    on-sun: '#14161A'
    focus: '#6D9BFF'
    urgent: '#FF8A80'
    high: '#FFB066'
typography:
  family: 'Mona Sans, system-ui, sans-serif'
  small: '13px'
  body: '15px'
  heading: '30px'
  heading-phone: '26px'
  key: '11px'
  regular: 430
  medium: 560
  bold: 680
---

# Design

This is the end state of the second quiet design, approved on 2026-12-29. A page has it from its slice of [the plan](docs/plan.md) on.

## Character

A quiet tool. The headline of a page is the state or the decision, not the name of the page: "6 need you, 1 task is late". The rules for its words are in SPEC.md (R-084). The name or the path of the page is small above it. Words, size and space make the order, not boxes, shadows or colors.

- No text explains the screen. Labels, values and errors are enough.
- There are three sizes and three weights of text, and two colors: `ink` and `mid`. Only a key cap is smaller.
- No page stops at a narrow width. On a wide window, the space holds more of the same subject, such as the activity beside an entry.
- On the phone, controls are at least 44 px high.

## Logo

- The mark is a letter d. Its bowl is the filled circle that stands for the owner, and its stem has the measures of the font.
- The logo is the whole name, `docket`, and begins with the mark. The mark never stands beside the name.
- The mark alone is for an app icon, a browser tab and a large picture: light on `#14161A`.
- The logo has one color: the ink of the page. It has no green, no gradient and no frame.
- The space around it is at least as wide as the stem of the d. The whole name is at least 60 px wide.
- The files are in [docs/brand](docs/brand).

## Color

- Most of a page is `ink` and `mid` on `page`. `side` is the sidebar and a card. A gray surface marks the open entry of a list.
- `go` is the one main action of a page. A page has at most one. A switch is `ink`. `ok` is for passed checks.
- `sun` is the color of the owner: only the number of the Inbox, the circle of the owner in the picture of the week, and the dot of the running timer.
- `waiting` is only the surface of what waits for the owner on the board, and of a match in a search.
- `alarm` marks what is late, stale, urgent or failed, or cannot be undone. It always comes with a word.
- Only the priorities Urgent and High have a color. The word is always there. A card does not name the priority Normal.
- A status has a circle: empty for Ready, a part of it filled for Active and Review, full for "Needs you", with a sign for Completed and Cancelled, and dashed for Backlog. The word is beside it.
- A project has no color on the pages.
- The theme follows the system.

## Actors

- The owner is a small filled circle.
- An agent has the small logo of its product, without a frame, followed by the name of its key. The name of the key tells the product: Claude, Codex or Antigravity (also `agy`). Any other agent has the first two letters of the name in a dark square. Claim numbers are not on the pages.
- Docket itself is a gear.

## Pages

- **Frame:** a gray sidebar. Search with Ctrl+K and New are at the top. Then Inbox with its number, At work with the stale claims, Board, Plan, Dump and Time, the projects by workspace with the number that waits and the logos of the agents at work, and the views. The running timer, Settings and About are at the bottom. Settings has the number of the problems, or the word for an update. On the phone, the bar has Inbox, Board, New as a plus, Dump and More, which has the number of the problems or a dot for an update. The running timer is a bar above it. All other pages, the projects and the views are in More.
- **Way:** Workspace / Project / Task, or Dump / Idea, above the headline. Each step above the current one is a link. Back is a button of its own beside it. It names the page before, or is an arrow on the phone and when it goes to the page above.
- **Inbox:** the list and the open entry side by side, with the actions in a bar that stays at the bottom. The proof comes before the decision: the summary, the pictures, how to check it, what was not tested, the pull request with its checks, and the reviewer. An answer is selected in its place, then sent. On the phone, the list is first, then the entry.
- **Empty Inbox:** the picture of the week, then who is at work. Each finished task is a circle, its area is the time, and the circles are in groups by day.
- **At work:** the claims with their last note, last entries, progress and sign of life. A stale one is first, on the surface `alarm-page`. The tasks that an agent can start are beside them, in the order of `next_task`.
- **Task:** the actions at the top, the text, the checklist with its next open item in bold, and the activity. At the side are only the facts that exist, and Add.
- **Board:** gray cards, yellow in "Needs you", with one line of facts, and a second one for the agent. Backlog, Completed and Cancelled are a line below the columns. During a drag, the card is dim and the whole target column is marked. The list is a table on the same page, with a bar at the bottom for the selected rows.
- **Filter:** a panel at the right, or a sheet from below on the phone. The board changes behind it. Each part of the filter is a chip under the headline.
- **Plan:** the roadmap with a mark on each date and one line for the projects without a milestone, and the calendar.
- **Dump:** the field for a new idea, then the ideas. An idea has its content at the left, and its notes, relations and tags at the right.
- **Time:** the projects, the days and the agents, and the typical wait.
- **Search:** Ctrl+K opens a field over the page. It finds pages, projects and tasks, creates a task, and leads to the page Search, which has one large field, finds all text and marks the match.
- **Settings and About:** sections in two columns on a wide window. A connection with a problem, and a version that is there or failed, come first.
- **Forms:** an error is under its field. An error of the server is a block above the buttons, the text stays, and the button says "Try again". A conflict shows the two texts side by side.
- **States:** an empty page says so in its headline, and has the first step where there is one. Before the first task, the Inbox has the form for it, a text to copy for an agent, and the connections. A page that loads keeps its frame and has bars in place of its lines, after a short pause. When the server does not answer, a red band says so and gives the time of what is shown.

## Decision log

- 2026-12-25, approved: the Mix. The home page of direction A (Inbox), the task page of direction C (Desk), the board of direction B (Stream).
- 2026-12-25, approved: round for the owner, square for agents, a gear for Docket.
- 2026-12-25, rejected: direction B for the home page (one column of open decisions) and direction C for the home page (three columns with a drawer).
- 2026-12-25, rejected: generated pictures for agents. Product logos were rejected too, until 2026-12-27.
- 2026-12-27, superseded: the Mix of 2026-12-25, its compact layout and its quiet character, with Onest as the font.
- 2026-12-27, superseded on 2026-12-28: the direction "Pro" for all pages, with two ideas of the direction "Bold": the question as the headline, and the title size by priority on the board.
- 2026-12-27, rejected: the direction "Bold" as the base.
- 2026-12-27, approved: "Inbox" as the name of the home page. The roadmap and the calendar are one page, "Plan".
- 2026-12-27, approved: the official product logo in the badge of an agent.
- 2026-12-28, approved: the quiet design for all pages, in the look of Herald. The owner found "Pro" too much.
- 2026-12-28, superseded: icons in the menus, a bar in the accent color at the current entry, the title size by priority, the colors of projects on the pages, the tabs of a project and of Settings, and the frame around the logo of an agent.
- 2026-12-28, approved: a color for each priority.
- 2026-12-28, approved: "Needs you" is the first column of the board, and milestones without a date are in one column.
- 2026-12-28, approved: the logo "Your dot", a d from the circle of the owner. Rejected: a D from a square and a half circle, a list with its first entry in yellow, and a slip with a stub.
- 2026-12-29, approved: the section "Version" in Settings, with the button Update, the word "Update" at the entry Settings, a dot at More on the phone, and a page with one headline during the update.
- 2026-12-29, approved: the second quiet design for all pages, "Quiet". Not chosen: "Signal", with yellow on the open entry.
- 2026-12-29, superseded: the 34 px headline with the name of the page, the second gray for text, the dark mark on the open entry, a color for each priority, words only in the menu, what waits in the sidebar on each page, the claim numbers, and the page Search in the menu.
