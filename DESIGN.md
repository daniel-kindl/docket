---
name: Docket
description: A polished tool for work. The next decision is the biggest thing on the page.
colors:
  light:
    canvas: '#E9EDEB'
    sheet: '#FFFFFF'
    ink: '#14201B'
    muted: '#4F5E57'
    line: '#D8DFDB'
    accent: '#0C6A4D'
    turn: '#A83C08'
    turn-surface: '#FDEADD'
    danger: '#B42318'
    projects:
      ['#2F6FED', '#087A68', '#C23F8F', '#7A4DDB', '#8A6100', '#0B7391', '#8A5A3C', '#5B7016']
  dark:
    canvas: '#0D1210'
    sheet: '#171F1B'
    raised: '#212B26'
    ink: '#E9F0EC'
    muted: '#9AAAA2'
    accent: '#62D3A7'
    turn: '#FFA36B'
    turn-surface: '#38231A'
    danger: '#FF8F85'
    projects:
      ['#7AA5FF', '#4FD1BA', '#EE86C3', '#B79BFF', '#E0B84A', '#63C6E6', '#D0A182', '#B3C95A']
typography:
  family: 'Mona Sans, system-ui, sans-serif'
---

# Design

## Character

A polished, professional tool. White sheets lie on a quiet green-gray canvas. Size and weight make the order of what to read, not lines and boxes. On the phone, controls are at least 44 px high.

## Color

- `accent` marks the main action and progress.
- `turn` marks only what waits for the owner. Nothing else is orange, except a warning that work can be lost or is out of date, and the match in a search.
- `danger` marks what is late, urgent or cannot be undone. It always comes with a word.
- A project has one of eight colors, always next to its key or its name. A new project gets the color that the fewest projects have.
- The theme follows the system.

## Actors

- The owner is a filled circle.
- An agent is a square badge with the logo of its product, followed by the name of its key. The name of the key tells the product: Claude, Codex or Antigravity (also `agy`). Any other agent has the first two letters of the name. A claim number follows as `#3`.
- Docket itself is a gear.

## Pages

- **Frame:** the sidebar has New task, Inbox, Board, Plan, Dump, Time and Search, then the saved views, then the projects, and Settings at the bottom. On the phone, the bar has Inbox, Board, New task, Dump and More.
- **Current entry:** a bar in `accent` marks it in the sidebar, the menus and the queue. A lighter surface or a color alone is not enough. An outline in `accent` marks where a dragged entry lands.
- **Inbox:** the queue on the left, the selected entry in the middle, the agents at work on the right. The question of an agent is the headline of its entry. On the phone, the list opens an entry as its own page.
- **Task:** the content in the sheet, the facts beside it.
- **Board:** the size of a title follows the priority. Backlog, Completed and Cancelled are folded. The column "Needs you" has the color of `turn`. The list is on the same page.
- **Plan:** the roadmap and the calendar. On the roadmap, the time line is between the names of the projects and Now, Next and Later. A ring in the color of the project shows the progress. Without room for the time line, each project has a list. In the calendar, a due task and a target have the color of the project, and a target has a flag too. On the phone, the calendar has only today and the days with something.
- **Dump:** the list on the left, the open idea on the right. A row has the first picture of the idea, or a sign for a link or a text. The first line of the text is the title. On the phone, an idea has the page for itself.
- **Search:** a dialog over each page, on the phone over the full screen. It has the first results of each kind and marks the match in a title. The page of the search has all results.
- **Time:** the totals of the period, a bar for each day, week, month or year, and a table by project and task. The waiting is not in the bars, because it goes on beside the work.
- **Projects:** a card for each project, with what needs the owner, who works and the next milestone.
- **Project:** its tasks, its milestones and its settings are tabs. The page takes the color of the project only next to its key.
- **Settings:** the agents with their keys, the connections and the archive are tabs. A new key has the color of `turn` until the owner leaves the page, because Docket shows it once. When a connection has a problem, Settings has a warning sign in the sidebar, and More on the phone.
- **States:** an empty page has the first step as a button. A page that loads has bars in place of its lines, after a short pause. When the server does not answer, a band over the page says so and gives the time of what is shown.

## Decision log

- 2026-12-25, approved: the Mix. The home page of direction A (Inbox), the task page of direction C (Desk), the board of direction B (Stream).
- 2026-12-25, approved: round for the owner, square for agents, a gear for Docket.
- 2026-12-25, rejected: direction B for the home page (one column of open decisions) and direction C for the home page (three columns with a drawer).
- 2026-12-25, rejected: generated pictures for agents. Product logos were rejected too, until 2026-12-27.
- 2026-12-27, superseded: the Mix of 2026-12-25, its compact layout and its quiet character, with Onest as the font.
- 2026-12-27, approved: the direction "Pro" for all pages, with two ideas of the direction "Bold": the question as the headline, and the title size by priority on the board.
- 2026-12-27, rejected: the direction "Bold" as the base.
- 2026-12-27, approved: "Inbox" as the name of the home page. The roadmap and the calendar are one page, "Plan".
- 2026-12-27, approved: the official product logo in the badge of an agent.
