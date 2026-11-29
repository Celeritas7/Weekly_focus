# F2 — Arrow-style tree diagram (v191)

## Scope
Starting checkpoint: merged F1 v190 main `19cf64dc18fc525f97fa48bc0ae9c23a91579513`. The connected
diagram is inspired by the existing Arrow workspace in
`Celeritas7/App_generation_offline/General/Arrow/index.html`
(reviewed at a71f23fd86b4d86b7f49edf0dd59a9d9d41d43ce).

## Application behavior
- From a full project card, use **Tree diagram** beside the existing
  expandable **Task tree** outline. From the weekly goal references panel,
  **View project tree** opens the selected project's complete active tree.
- Left-to-right connected cards use the stored parentId hierarchy; flat
  tasks stay flat. Explicit kind/type phase, batch, review, milestone or
  checkpoint (or checkpoint:true) metadata distinguishes their presentation.
  No relationships or checkpoint status are inferred from task titles.
- The project/branch totals count active terminal checklist tasks once.
  Archived/deleted branches are excluded; parked tasks remain counted.
  Parent closure remains separate from leaf completion.
- Click branch disclosure controls, Collapse branches or Expand all.
  Fit, actual-size 100% and zoom buttons change only presentation.
  Native scroll/swipe explores the larger canvas. View state is page-local.
- Dialog has labelled controls, keyboard/Escape close, a focus return
  path and textual statuses. The existing outline and checklist remain
  the accessible non-diagram alternative.
- Malformed/unsupported graphs display an explicit unresolved message
  instead of fabricated nodes. Closing or account/board reset clears the
  diagram. Live rendering follows changed task graph data.

## Verification
Six pure layout regressions cover scoped identity, connectors, overlapping
branch progress, collapsed descendants, archived/deleted/parked semantics,
explicit checkpoint metadata, invalid data and deep layout. The browser
scenario covers the shipped full-card diagram at phone and desktop widths,
zoom, fit, collapse/expand, keyboard close, original outline and unchanged
task data. Existing F1 and prior regression suites remain unchanged.

## Limits / next phase
This is visualization, not a nested-task authoring or revision-writer
activation phase. No source tasks are changed by diagram controls. Existing
nested editing safety gates remain closed. The reference panel opens the
full selected project tree rather than a new cross-project dependency graph.
Fit may reduce text on large trees; use 100%/zoom and scroll for inspection.
No production DB work, migrations, PC work, new dependency or hosting
configuration. Physical Android/iPad/desktop acceptance remains later.
Next: R3D — Roadmap publication fairness, then F3 and Review 2.
Production revision-aware writer activation remains NO-GO.
