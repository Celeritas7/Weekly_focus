# A2B-9 — Enrolled nested and recurring checklists

Baseline v194, PR #111. Explicitly opt the existing enrolled checklist view
into advanced typed operations; production remains on its existing path.

- The private transaction shares entry/board locks, scope, revisions, clocks
  and receipts with earlier writers. Ordinary flat and Roadmap endpoints
  remain flat-only. Validate raw stable IDs, parent links and graph shape;
  reject cycles, missing parents, shared/occurrence records and unknown schemas.
- The existing TaskEngine validates UI actions. The SQL transition independently
  checks graph constraints. Active descendants must finish before a parent;
  reopening, restoring, adding or moving unfinished work reopens ancestors.
  Preserve archived children, tombstones, history, source and extension fields.
- Actual card controls support add-child, reparent, ordinary task settings,
  completion, reorder, remove and archive/restore. No generic payload update.
- Repeat and weekly schedule controls use typed operations. Next run records
  completed structural leaves, reopens active rows and preserves hidden records.
  Weekly rollover checks server time, schedules the next Monday in Japan time
  and uses a stable operation identity for the same observed due boundary.
  Pending operations survive reload; exact receipts prevent duplicate runs.
  Recurrence conflicts are not rebased onto another run: review saved state
  and explicitly issue a new action if still appropriate.
- Real PostgreSQL and Chromium regression cases exercise the existing entry
  points and prior flat/lifecycle/integration tests.

Limits: this is an isolated advanced preview, not a mounted production writer.
No new recurring-occurrence data model, shared-source nested mutation, hosted
scheduler, service worker changes, live integrations or device acceptance.
Weekly checks occur on an open connected preview, not a background job.
Combined mounting/enrollment and hosted-compatible installation remain
A2B-10/A2B-11. No hosted SQL, permissions, build bump, PC work or automatic merge.
