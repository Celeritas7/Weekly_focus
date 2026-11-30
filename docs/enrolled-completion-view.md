# A2B — Rendered enrolled completion view

Baseline v194, PR #106 merged. The existing seeded application preview
now has a second, narrow completion controller that uses the enrolled
revision transport and activation-fence PostgreSQL functions. The normal
production shell is unchanged and does not load this controller.

## Behavior
- Mount using the existing preview checklist command/renderer; use the real
  full-card checkbox on desktop and mobile-width Chromium.
- Load the authoritative snapshot or the account/board/epoch scoped saved
  snapshot. A local queued checkbox value is shown only against the same
  base revision. Lock input during synchronization, pending edits or review.
- Show conflict details and two explicit choices, Keep saved task or Apply
  my edit. Retry uses the current observed revision; an uncertain response
  retains the existing operation ID and is retried using Sync now.
- A lost verified scope clears the displayed task and stops dispatch.
  Offline and online events refresh or resume the scoped queue. No legacy
  writes, nested edits, lifecycle changes, or unrelated task fields.
- The current preview gate is per-project; mixed unsupported checklists are
  conservatively read-only rather than accepting only some rows.

## Verification
The existing browser/database workflow now runs a rendered acceptance
scenario against the same synthetic PostgreSQL activation-fence functions:
two browser contexts at desktop and mobile widths, actual checkbox controls,
offline edit, competing completion/reopen, both explicit conflict choices,
lost commit response and replay, and lost verified scope. It checks the
real persisted revision, exact request identity, receipt count and unchanged
notes/rating. This uses an RPC shim and synthetic authentication, not hosted
PostgREST or a physical device.

## Limits
This is isolated UI integration, not a production activation or general
task editor. The controller is scoped to one explicit sample item; real
enrollment discovery, board/account lifecycle wiring, other task mutations,
legacy queue handoff, shared writers and hosted qualification remain.
No application build bump, migration, permission, hosted data, PC work
or new infrastructure. Do not install the fixture SQL. Production
activation remains NO-GO.
