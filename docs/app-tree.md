# App tree (v213, categories and horizontal layout v214)

Sphere → **App tree** shows Akatsuki, the base, with your categories branching off it and every app under its category.

## Categories (v214)
- A category is a Week board app group (`weekly_focus_groups`, already loaded by Weekly Focus; nothing new is read). Order and colour follow the Week board: Focus group first, then group order.
- An Akatsuki app is placed by its paired Weekly Focus app. In two groups → shown under both. No paired app or no live group → **No category**. Only archived groups → **In an archived group**.
- Each app card carries its Hub status. **Group by: Status** switches back to the status branches.
- **Layout**: Vertical (phone: one column; desktop: branches side by side) or Horizontal (root left, categories in a column, apps to the right; scrolls sideways inside the tree). The choice is stored on the device as `wf_app_tree_view`.

## Where the data comes from
| What | Read from | Written by |
|---|---|---|
| Apps with a signed contract (Hub card) | `akatsuki_apps` | Akatsuki Hub |
| Status, priority, build order, Weekly Focus pairing | `akatsuki_app_plan` (R075) | Akatsuki Hub only |
| Open/done tasks, last activity, Five place | `akatsuki_wf_app_progress` (R075 view over Weekly Focus) | Weekly Focus, as usual |
| Categories | Week board app groups already in Weekly Focus | Weekly Focus Week board |

All three reads are filtered to the signed-in owner and checked again on arrival. Weekly Focus never writes the plan, so it stays in one place. The last good answer is kept per account on this device and shown with its time when offline or when a read fails.

## Rules (same as the Hub, `js/akatsuki-app-tree.js` at Akatsuki c5b35e7)
- **Contract pending**: the app has no Hub card (added from Weekly Focus in the Hub, or in the Five).
- **Pairing**: a choice made in the Hub wins; otherwise names that differ only by spacing, `_`, a trailing "app" or one letter are matched.
- **Priority**: the Hub's, else the Weekly Focus priority.
- **Build order**: rank set in the Hub, then Five place, priority, most recent work. Done apps leave the order.

## Tap-through
An app paired with a project on the open board opens that project's Tree/Kanban window (`openTaskDiagram`). Apps not paired, or paired with a project on another board, say so instead of opening.
