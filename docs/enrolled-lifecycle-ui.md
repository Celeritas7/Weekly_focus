# A2B-7 — Enrolled project, entry and board lifecycle

Baseline v194, PR #109 merged. Extends the disposable activation-fence
candidate and the existing epoch-scoped outbox. No production migration or
feature flag, enrollment, hosted write, or PC work.

- The fixture inventory row holds a reserved/created/closed state and
  stable project identities. A board revision covers inventory and every
  constituent entry mutation, including the earlier flat checklist writer.
  Inventory/entry mutations share the board lock, epoch and owner boundary.
- Creation writes inventory and a minimal entry atomically. Project name
  and group, entry objective, notes, priority, active/archive/update flags
  are explicit typed changes; unknown fields, task identities, source and
  notes are retained. Project removal is a reversible entry tombstone.
  Closure is atomic, retains every entry, and refuses identity reuse.
- Existing app add dialog, card fields, note editor, removal and board menu
  commands are connected in an isolated lifecycle view. The toolbar also
  exposes reserved-board creation, restore, closure and sync. No optimistic
  whole-payload writes. Typed pending work is retained across offline reopen;
  conflicts display the retained intent and require explicit discard plus
  a new visible action rather than automatic rebasing. Receipts are exact.
- The existing mandatory CI jobs run real PostgreSQL owner/epoch/rollback
  and concurrency checks (including closure racing a checklist edit) and
  a rendered Chromium desktop/mobile-width scenario in the synthetic
  shell. Existing completion/edit tests remain intact.

Limits: the synthetic inventory is not a hosted migration. New boards must
already have an administrator-reserved epoch; arbitrary enrollment and
multi-board switching are A2B-10. Closure refuses a board containing
non-project records rather than dropping them (remaining writer and hosted
qualification are A2B-8 through A2B-11). The isolated lifecycle view is
separate from the existing ordinary-checklist preview; the single queue
blocks incompatible retained operations. Combined production mounting is
still A2B-10. No real device or hosted acceptance is claimed.
