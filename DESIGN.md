---
name: Docket
description: A quiet tool for work. One thing to decide, in large words on an empty page.
colors:
  light:
    page: '#FFFFFF'
    side: '#F3F4F6'
    raised: '#FFFFFF'
    ink: '#14161A'
    mid: '#555B66'
    quiet: '#626874'
    line: '#E3E5E9'
    ring: '#D6D9DF'
    field: '#858B97'
    selected: '#14161A'
    on-selected: '#FFFFFF'
    go: '#0D8341'
    on-go: '#FFFFFF'
    ok: '#0B7A3B'
    alarm: '#B3261E'
    alarm-page: '#FDECEB'
    waiting: '#FFF1CF'
    on-waiting: '#6B4700'
    focus: '#2F6BEA'
    urgent: '#B3261E'
    high: '#A34700'
    normal: '#2459C4'
    low: '#0B6E7F'
  dark:
    page: '#17191D'
    side: '#101215'
    raised: '#24272D'
    ink: '#F1F2F4'
    mid: '#ADB2BC'
    quiet: '#9AA0AB'
    line: '#2B2E35'
    ring: '#3A3E47'
    field: '#7C828E'
    selected: '#F1F2F4'
    on-selected: '#14161A'
    go: '#35C274'
    on-go: '#04200F'
    ok: '#4FD48A'
    alarm: '#FF8A80'
    alarm-page: '#3B1D1B'
    waiting: '#40320F'
    on-waiting: '#FFDF9C'
    focus: '#6D9BFF'
    urgent: '#FF8A80'
    high: '#FFB066'
    normal: '#8FB3FF'
    low: '#6CCBD8'
typography:
  family: 'Mona Sans, system-ui, sans-serif'
  body: '14px'
  heading: '34px'
  heading-phone: '28px'
---

# Design

This is the quiet design. Each page has it.

## Character

A quiet tool. The page is white and almost empty, and the one thing to decide is the biggest on it. Words, size and space make the order, not boxes, shadows, icons or colors. A line separates what does not belong together. On the phone, controls are at least 44 px high.

## Logo

- The mark is a letter d. Its bowl is the filled circle that stands for the owner, and its stem has the measures of the font.
- The logo is the whole name, `docket`, and begins with the mark. The mark never stands beside the name.
- The mark alone is for an app icon, a browser tab and a large picture: light on `#14161A`.
- The logo has one color: the ink of the page. It has no green, no gradient and no frame.
- The space around it is at least as wide as the stem of the d. The whole name is at least 60 px wide.
- The files are in [docs/brand](docs/brand).

## Color

- Most of a page is `ink`, `mid` and `quiet` on `page`. `side` is the sidebar and a card.
- `selected` marks the entry that is open: dark, with light words.
- `go` is the one main action of a page. A page has at most one.
- `waiting` is only the surface of what waits for the owner on the board, and of a match in a search.
- `alarm` marks what is late, stale or failed, or cannot be undone. It always comes with a word.
- Each priority has a color of its own, everywhere it is named. The word is always there. A card does not name the priority Normal.
- A project has no color on the pages.
- The theme follows the system.

## Actors

- The owner is a small filled circle.
- An agent has the small logo of its product, without a frame, followed by the name of its key. The name of the key tells the product: Claude, Codex or Antigravity (also `agy`). Any other agent has the first two letters of the name in a dark square. A claim number follows as `#3`.
- Docket itself is a gear.

## Pages

- **Frame:** a gray sidebar with words only: Inbox with the number that waits, Board, Plan, Dump, Time, Search and Settings. Below them is what waits for the owner, on each page. New task and Idea are at the bottom. On the phone, the name and Add are at the top, and the bar has Inbox, Board, Plan, Dump, Time and More. More is a page with Search, Projects, Settings and the views.
- **Current entry:** a raised surface marks the page in the sidebar, and a dark one the open entry of the queue. In the bar of the phone, it has a line above it.
- **Inbox:** one entry. The question of an agent is the headline, and its answers are buttons. A finished task has its picture beside what was done, how to check it and the actions. The small facts and the folded activity follow. Below the entry, in quiet lines, are who is at work and what agents ended this week. On the phone, the other entries that wait are below the open one.
- **Task:** the title, one line of facts, the text and its actions, the activity and the field for a comment. The other facts are at the side.
- **Board:** a menu has the projects, the views and the way to the page Projects. "Needs you" is the first column. All titles have the same size, and a card has one line of facts. Backlog, Completed and Cancelled are a line of words below the columns. The list is a table on the same page.
- **Plan:** the roadmap and the calendar. The roadmap has a lane for each project, with a line for today and one column for what has no date. In the calendar, a due task is gray and a milestone is dark. The phone has lists.
- **Dump:** the field for a new idea, then the ideas as rows.
- **Search:** a page with one large field. It marks the match.
- **Time:** four totals, a bar for each day, week, month or year, and a table by project.
- **Projects, a project and Settings:** one page each, in sections with their name at the side. No tabs. The page Settings has a warning sign in the sidebar, and More on the phone, when a connection has a problem.
- **States:** an empty page says so in its headline, and has the first step as a button. A page that loads has bars in place of its lines, after a short pause. When the server does not answer, a red band says so and gives the time of what is shown.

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
