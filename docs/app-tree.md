# App tree (v213)

Sphere → **App tree** shows every app as a branch of Akatsuki, the base.

## Where the data comes from
| What | Read from | Written by |
|---|---|---|
| Apps with a signed contract (Hub card) | `akatsuki_apps` | Akatsuki Hub |
| Status, priority, build order, Weekly Focus pairing | `akatsuki_app_plan` (R075) | Akatsuki Hub only |
| Open/done tasks, last activity, Five place | `akatsuki_wf_app_progress` (R075 view over Weekly Focus) | Weekly Focus, as usual |

All three reads are filtered to the signed-in owner and checked again on arrival. Weekly Focus never writes the plan, so it stays in one place. The last good answer is kept per account on this device and shown with its time when offline or when a read fails.

## Rules (same as the Hub, `js/akatsuki-app-tree.js` at Akatsuki c5b35e7)
- **Contract pending**: the app has no Hub card (added from Weekly Focus in the Hub, or in the Five).
- **Pairing**: a choice made in the Hub wins; otherwise names that differ only by spacing, `_`, a trailing "app" or one letter are matched.
- **Priority**: the Hub's, else the Weekly Focus priority.
- **Build order**: rank set in the Hub, then Five place, priority, most recent work. Done apps leave the order.

## Tap-through
An app paired with a project on the open board opens that project's Tree/Kanban window (`openTaskDiagram`). Apps not paired, or paired with a project on another board, say so instead of opening.
