# Tree and Kanban project views (v212)

Builds on the F2 tree diagram (PR #100, `docs/arrow-style-task-diagram.md`). Arrow's
Board and Tree (`Celeritas7/App_generation_offline/General/Arrow/index.html`) were the
reference; only the interactions that fit Weekly Focus's stored task data were kept.

## What it does
- A full project card has **Tree diagram** and **Kanban** beside the Task tree outline;
  the checklist stays right under them. Both open the same workspace with **Tree** and
  **Kanban** tabs (arrow keys move between tabs).
- One **Branch** filter is shared: in Kanban it shows only that branch's cards; in Tree it
  collapses the other branches, highlights the chosen one and shows its leaf progress.
  Switching tabs keeps the project, filter, collapsed branches and zoom.
- Kanban columns come from what Weekly Focus stores: **Open**, **Parked** (`lat`, which is
  also what a Roadmap "skip" writes; a task under a parked branch is parked with it) and
  **Done**. There is no stored "in progress" or "blocked" field, so those Arrow columns are
  not shown. Archived and deleted tasks are left out, as in the outline and tree.
- Each active task (branches too) has one card: kind, title, parent path (so two "Call"
  tasks under different parents are told apart), due date, urgent/countdown flags,
  leaf progress for branches, and "Parked with …" when an ancestor is parked.
- Tapping a card title opens the existing task details; closing them returns to Kanban
  with the same card focused.

## Moves
Moves call the existing actions only, so their saving, outbox retry and conflict handling
are unchanged, and parent, sibling order, Special Flow order and other fields are kept.

| From → to | Action used | Rule |
| --- | --- | --- |
| Open → Done, Parked → Done | complete (`completeChecklistTask`) | only when every nested task is done |
| Done → Open | reopen (same action) | always |
| Open → Parked | park (`setTaskParked`, shared with the checklist) | always |
| Parked → Open | bring back | only for the task that was parked itself |
| Done → Parked | not offered | reopen first |

Every move is a button on the card (tap, or Tab + Enter). On a computer, cards can also be
dragged to a column; a drop is accepted only where the button would be.

Availability uses the same checks as the checklist buttons. In production, nested
(parent-child) checklists are read-only (the existing writer refuses nested edits), so
their Kanban is readable with a note and no active moves. Flat checklists can be moved
online or offline; offline moves save on the device and sync on reconnect. The
revision-aware sync view (not switched on in production) allows done/reopen on nested
checklists.

## Tests
- `node --test tests/task-engine.cjs`: columns, one card per task, repeated names,
  move rules, branch filter, and a Kanban completion changing exactly one Tree branch.
- `tests/startup-browser.cjs`: two-phase project at 390 and 1280 px (switching, filter,
  task details round trip, keyboard), nested completion through a sync-view stand-in,
  flat moves by tap, keyboard and drag, and an offline move on a cached board through
  reload and reconnect.
