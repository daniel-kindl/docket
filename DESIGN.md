---
name: Docket
description: A quiet, compact work board. Orange means that it is the owner's move.
colors:
  light:
    background: '#F4F5F6'
    panel: '#FFFFFF'
    line: '#DCDFE2'
    control-border: '#838B92'
    ink: '#16191C'
    muted: '#565D64'
    hover: '#ECEEF0'
    selected: '#E3E6E9'
    turn: '#AD400A'
    on-turn: '#FFFFFF'
    success: '#1B6E42'
    danger: '#B3261E'
  dark:
    background: '#121416'
    panel: '#1A1D20'
    line: '#30353A'
    control-border: '#747C84'
    ink: '#ECEFF1'
    muted: '#A5ADB4'
    hover: '#23272B'
    selected: '#2C3136'
    turn: '#FF9D61'
    on-turn: '#1A0D04'
    success: '#74D39B'
    danger: '#FF8D83'
typography:
  family: 'Onest, system-ui, sans-serif'
  page-title: 15px
  task-title: 20px
  text: 14px
  interface: 13px
  small: 12px
rounded:
  badge: 3px
  row: 4px
  control: 6px
  panel: 8px
spacing:
  space-1: 4px
  space-2: 8px
  space-3: 12px
  space-4: 16px
  space-5: 20px
  space-6: 24px
---

# Design

## Character

A quiet tool. Surfaces are neutral, and the layout is compact on the desktop. On the phone, controls are at least 44 px high.

## Color

- `turn` marks only what waits for the owner: counts, open questions, Done tasks and the main action for them. Nothing else is orange, also not a notice or a focus ring.
- `success` and `danger` always come with a word.
- The theme follows the system.

## Actors

- The owner is a filled circle.
- An agent is a square badge with the first two letters of its key name, followed by the name. A claim number follows as `#3`.
- Docket itself is a gear.

## Pages

- **Waiting for you:** the queue on the left, oldest first in each group, with the agents at work below it. The selected task with its proof and its actions is on the right. On the phone, the list opens the task as its own page.
- **Task:** a strip at the top shows each step, who did it and where the task is now. The task is below on the left, the activity on the right.
- **Board:** Backlog, Completed and Cancelled fold to narrow columns, so that the columns with moving work get the space.
- **Phone:** the bar at the bottom has Waiting for you, Board, Add task and More. More has the other pages.

## Decision log

- 2026-12-25, approved: the Mix. The home page of direction A (Inbox), the task page of direction C (Desk), the board of direction B (Stream).
- 2026-12-25, approved: round for the owner, square for agents, a gear for Docket.
- 2026-12-25, rejected: direction B for the home page (one column of open decisions) and direction C for the home page (three columns with a drawer).
- 2026-12-25, rejected: product logos and generated pictures for agents.
