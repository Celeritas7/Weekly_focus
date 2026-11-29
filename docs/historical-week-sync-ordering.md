# R1C — historical week synchronization ordering (v179)

## Reproduced defect
On v178 a draft at revision 3 was removed from `weekRecent` after a matching response. An older delayed revision 2 response subsequently replaced it. Explicit draft selections existed only in memory, and a successful acknowledgment removed its outbox entry before the debounced board cache write.

## Correction
- The existing paged entry refresh has a per-board generation and applied-read sequence; a response older than an already applied refresh cannot replace it. A failed later read does not suppress an earlier successful one.
- Weekly rows have a monotonic confirmed floor: drafts are compared by existing revision; immutable reviews retain the first confirmed snapshot and provenance. A missing or older refresh does not delete or replace a locally preserved valid weekly row. Other row merge rules remain unchanged.
- Confirmed weekly rows are synchronously retained under `wf_week_confirmed:` + JSON.stringify([owner, board]) before dequeue; local storage failure leaves the original pending operation for retry. Reopening restores this floor before applying pending operations, even if the board cache had not caught up.
- Explicit per-week draft selections (including New blank draft) persist under `wf_week_draft_selection:` + JSON.stringify([owner, board]). A temporarily absent selection is retained and read-only rather than replaced with a different draft. Reload still forks a new independent writer on edit, as in C5.
- A known newer/conflicting confirmed revision is not overwritten by an older queued operation; its original pending payload is retained for manual recovery. This is not a cross-tab or server compare-and-swap protocol; that remains a later release-readiness phase.
- Existing review content identities, insert-ignore/readback confirmation, legacy dirty-note recovery, and account/board outbox semantics are preserved. Explicit sign-out follows existing cache/discard behavior. No production schema changes or writer activation.

## Acceptance
The week-history suite includes delayed response ordering, acknowledgment/reload durability, storage failures, pending edit preservation, immutable review provenance, scoped selection and missing-selection recovery. Existing browser offline and historical review tests remain required. Physical-device verification remains separate. The confirmed cache is additive; if storage is exhausted, pending records are deliberately retained rather than silently cleared.
