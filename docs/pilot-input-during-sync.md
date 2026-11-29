# C3 — Isolated pilot input during synchronization

The pilot previously returned from run(action) while busy even when
checklist or scheduling controls appeared enabled. C3 deliberately chooses
visible native input disabling over buffering additional mutations.

- On entry to a sync/edit, lock checklist toggles, archive/restore, weekly
  scheduling, next-run, review buttons, pause and manual sync immediately.
  Reapply the lock when the existing app renders fresh controls. The sample
  task may still be opened/read. Existing hierarchy-disabled controls remain
  disabled after release.
- Show an accessible status explaining synchronization, a pending offline
  edit, or a conflict awaiting review. With an unsent/review edit, block new
  mutations; allow manual sync and explicit conflict resolution when idle.
- Capture the displayed revision and exact intent before asynchronous work.
  Preserve the existing durable outbox, operation IDs, retry and review path.
  A reconnect/visibility/timer request arriving during an active pass requests
  a further sync pass; never replay a second user edit or silently rebase it.
- The held-request Chromium test exercises phone and desktop widths against
  the disposable PostgreSQL fixture, confirms native controls are disabled,
  verifies a rerender while held and a coalesced online wake-up, and checks
  the original operation ID/base/intent during held reconnect and review.
  The earlier offline conflict, archive/restore, repeat and scheduling tests
  remain in place. Actual verification results belong in the PR.

C3 changes only the isolated preview and tests. It does not activate preview
writers in the production application, alter the database schema or modify
production data. C4's consistent completion entry points, subsequent
corrections, physical-device tests and deployment remain separate.
