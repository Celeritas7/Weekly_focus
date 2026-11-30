# A2B-6 — Enrolled ordinary checklist editing interface

Base: PR #108, v194. This phase opts the isolated rendered preview into the
existing typed edit transport. It does not mount it in the production shell.

- Actual full-card add, rename (including the explicit writer), task settings
  (date/time, mode, urgency, countdown, place and context), tag cycle, park,
  revisit, bring back, reorder and remove controls submit typed operations.
- The pointer grip keeps its existing interaction; preview-only up/down
  controls also provide a touch/keyboard alternative. Reorder sends the full
  permutation and preserves parked and tombstone slots.
- A dialog or drag uses the captured displayed revision. Busy, pending,
  conflict and unavailable scopes prevent new commands. No rejection
  falls through to a legacy payload write. Settings cannot create board
  location suggestions in this isolated view; the task location is retained.
- Pending typed edits remain durable across reload and show their intent
  separately from the saved authoritative checklist. Conflict review shows
  saved and proposed values. Reapplication requires an eligible reviewed
  revision; the original operation is retried after a lost response.
- The existing completion-only fixture remains independently exercised.
  The added desktop/mobile-width Chromium scenario uses the shipped renderer,
  a synthetic shell and RPC shim, and isolated PostgreSQL. It is not a
  physical-device or deployed offline service-worker test.

Limit: one synthetic flat checklist, one outstanding operation per entry.
Nested/shared/recurring tasks, lifecycle, remaining shared writers, enrollment
handoff, production mounting and hosted/device acceptance remain out of scope.
No production SQL, grants, migrations, application build bump, PC work or
activation. Production revision-aware writer remains NO-GO.
