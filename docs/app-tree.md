# App tree (v213, categories v214, Axon-style Left/Top v215, tasks and all-apps Kanban v216)

Sphere → **App tree** shows Akatsuki, the base, with your categories branching off it and every app under its category.

## Categories (v214)
- A category is a Week board app group (`weekly_focus_groups`, already loaded by Weekly Focus; nothing new is read). Order and colour follow the Week board: Focus group first, then group order.
- An Akatsuki app is placed by its paired Weekly Focus app. In two groups → shown under both. No paired app or no live group → **No category**. Only archived groups → **In an archived group**.
- Each app card carries its Hub status. **Group by: Status** switches back to the status branches.
- **Akatsuki on** (v215): **Left** (Akatsuki left, categories in a column, apps to the right of their category) or **Top** (Akatsuki on top, categories in a row, apps stacked under their category), both drawn Axon-style with curved links inside a canvas you drag, pinch or wheel to move and zoom (−, %, +, Fit). **List** keeps the v213/v214 rail (phone: one column; desktop: branches side by side).
- **Folding** (v215): + / − on each category and on Akatsuki; Expand all / Collapse all. First open shows only the Akatsuki category (else the first with apps). Direction, grouping and folds are stored on the device as `wf_app_tree_view` (`layout`: left/top/list, `fold`, `rootShut`); an old `horizontal`/`vertical` value opens as Left.
- Layout math is the pure `WFAppTree.axonLayout(spec, dir)` (tested in `tests/app-tree.cjs`), same spacing idea as Axon: per-level columns or rows, parent centred on its children.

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

## Tasks in the tree (v216)
- An app paired with a project on the open board has a **+ n** fold (`a:<app key>` in `fold`, folded by default). Open, it lists the project's tasks in the engine's tree order (`TaskEngine.diagramLayout`), with state from `TaskEngine.kanbanModel` (Open / Parked / Done). A task with subtasks has its own fold (`t:<project id>|<task id>`, open by default).
- Left: tasks in a column to the right of the app; Top: under the app; List: under the card. Layout is part of `WFAppTree.axonLayout` (leaf `tasks`), folding order is `WFAppTree.visibleTasks`.
- Tapping a task opens its details (`openTaskSheet`). The tree never writes.

## All-apps Kanban (v216)
- **Kanban · all apps** in the toolbar, or an app card's **Kanban** button (which opens on that app's tab), opens `#allKanbanDialog`: one board with every task of the tree's paired apps, tabs **All apps** then one per app with counts, columns Open / Parked / Done.
- Moves go through the same code and gates as the project Kanban (`runKanbanMove`, `kanbanAvailability`): park/unpark, mark done, by drag or buttons. A card title opens task details and returns to the board.

## Tap-through
Tapping an app card still opens its project's Tree window (`openTaskDiagram`). Apps not paired, or paired with a project on another board, say so instead of opening, and have no tasks fold or Kanban button.
